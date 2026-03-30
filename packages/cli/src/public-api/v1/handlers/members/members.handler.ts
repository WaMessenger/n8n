import type { AuthenticatedRequest } from '@n8n/db';
import {
	PROJECT_EDITOR_ROLE,
	PROJECT_VIEWER_ROLE,
	PROJECT_ADMIN_ROLE,
	ProjectRelationRepository,
	ProjectRepository,
	UserRepository,
} from '@n8n/db';
import { Container } from '@n8n/di';
import type { AssignableProjectRole } from '@n8n/permissions';
import type { Response } from 'express';

import { ProjectService } from '@/services/project.service.ee';
import { UserManagementMailer } from '@/user-management/email';

import { apiKeyHasScopeWithGlobalScopeFallback } from '../../shared/middlewares/global.middleware';

type AddMember = AuthenticatedRequest<
	{},
	{},
	{
		projectId: string;
		email: string;
		role: number;
	}
>;

type UpdateMember = AuthenticatedRequest<
	{ projectId: string; userId: string },
	{},
	{ role: number }
>;
type DeleteMember = AuthenticatedRequest<{ projectId: string; userId: string }, {}, {}>;
type ListMembers = AuthenticatedRequest<{ projectId: string }, {}, {}>;

function parseProjectRole(role: string): AssignableProjectRole | null {
	if (role === 'project:admin') return 'project:admin';
	if (role === 'project:editor') return 'project:editor';
	if (role === 'project:viewer') return 'project:viewer';
	if (role === 'project:owner') return 'project:admin';
	if (role === 'project:personalOwner') return 'project:personalOwner';
	return null;
}

function parseProjectRoleId(roleId: number): AssignableProjectRole | null {
	if (roleId === 1) return 'project:viewer';
	if (roleId === 2) return 'project:editor';
	if (roleId === 3) return 'project:admin';
	return null;
}

export default {
	addMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: AddMember, res: Response) => {
			const { projectId, email, role } = req.body;

			if (!projectId) return res.status(400).json({ message: 'projectId is required' });
			if (!email) return res.status(400).json({ message: 'email is required' });
			if (role === undefined || role === null) {
				return res.status(400).json({ message: 'role is required' });
			}
			if (!Number.isInteger(role)) {
				return res.status(400).json({ message: 'role must be an integer' });
			}

			const projectRole = parseProjectRoleId(role);
			if (!projectRole) {
				return res.status(400).json({
					message: 'Invalid role. Must be one of: 1 (viewer), 2 (editor), 3 (admin)',
				});
			}

			const projectRepository = Container.get(ProjectRepository);
			const project = await projectRepository.findOneBy({ id: projectId });
			if (!project)
				return res.status(404).json({ message: `Project with ID ${projectId} not found` });

			const userRepository = Container.get(UserRepository);
			let user = await userRepository.findOneBy({ email });
			let newRole = PROJECT_EDITOR_ROLE;
			switch (role) {
				case 2:
					newRole = PROJECT_EDITOR_ROLE;
					break;
				case 1:
					newRole = PROJECT_VIEWER_ROLE;
					break;
				case 3:
					newRole = PROJECT_ADMIN_ROLE;
					break;
				default:
					newRole = PROJECT_EDITOR_ROLE;
					break;
			}
			const created = await userRepository.createUser({
				email,
				role: newRole,
			});

			if (!created) res.status(404).json({ message: 'problem in creating new user...1' });
			user = created.user;
			project.creatorId = user.id;
			const newProject = await userRepository.createProject(user);
			console.log('user is :', user);
			if (!user)
				return res.status(500).json({
					message: 'problem in creating user...2',
				});
			try {
				await Container.get(ProjectService).addUser(projectId, {
					userId: user.id,
					role: projectRole,
				});
			} catch (error) {
				if (error instanceof Error && error.message.includes('already')) {
					return res.status(409).json({ message: error.message });
				}
				throw error;
			}

			const inviteAcceptUrl = `${req.protocol}://${req.get('host')}/signup?inviterId=${req.user.id}&inviteeId=${user.id}&projectId=${projectId}`;
			console.log(inviteAcceptUrl);
			await Container.get(UserManagementMailer).invite({ email: user.email, inviteAcceptUrl });

			return res.status(201).json({
				userId: user.id,
				email: user.email,
				firstName: user.firstName,
				lastName: user.lastName,
				projectId,
				inviteAcceptUrl,
				role: projectRole,
				message: 'Member created/loaded and added to project successfully',
			});
		},
	],
	updateMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: UpdateMember, res: Response) => {
			const { projectId, userId } = req.params;
			const { role } = req.body;

			if (role === undefined || role === null) {
				return res.status(400).json({ message: 'role is required' });
			}
			if (!Number.isInteger(role)) {
				return res.status(400).json({ message: 'role must be an integer' });
			}
			const projectRole = parseProjectRoleId(role);
			if (!projectRole) {
				return res.status(400).json({
					message: 'Invalid role. Must be one of: 1 (viewer), 2 (editor), 3 (admin)',
				});
			}

			const projectRepository = Container.get(ProjectRepository);
			const project = await projectRepository.findOneBy({ id: projectId });
			if (!project)
				return res.status(404).json({ message: `Project with ID ${projectId} not found` });

			const userRepository = Container.get(UserRepository);
			const user = await userRepository.findOneBy({ id: userId });
			if (!user) return res.status(404).json({ message: `User with ID ${userId} not found` });

			const projectRelationRepository = Container.get(ProjectRelationRepository);
			const relation = await projectRelationRepository.findOne({
				where: { projectId, userId },
				relations: ['role'],
			});
			if (!relation)
				return res.status(404).json({ message: 'User is not a member of this project' });

			const oldRole = relation.role.slug;
			await Container.get(ProjectService).changeUserRoleInProject(projectId, userId, projectRole);

			return res.status(200).json({
				userId,
				projectId,
				role: projectRole,
				oldRole,
				message: 'Member role updated successfully',
			});
		},
	],
	deleteMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:delete' }),
		async (req: DeleteMember, res: Response) => {
			const { projectId, userId } = req.params;

			const projectRepository = Container.get(ProjectRepository);
			const project = await projectRepository.findOneBy({ id: projectId });
			if (!project)
				return res.status(404).json({ message: `Project with ID ${projectId} not found` });

			const userRepository = Container.get(UserRepository);
			const user = await userRepository.findOneBy({ id: userId });
			if (!user) return res.status(404).json({ message: `User with ID ${userId} not found` });

			await Container.get(ProjectService).deleteUserFromProject(projectId, userId);
			await userRepository.delete({ id: userId });

			return res.status(200).json({
				message: 'Member removed and deleted from system successfully',
				userId,
				projectId,
			});
		},
	],
	listMembers: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:list' }),
		async (req: ListMembers, res: Response) => {
			const { projectId } = req.params;
			const projectRepository = Container.get(ProjectRepository);
			const project = await projectRepository.findOneBy({ id: projectId });
			if (!project)
				return res.status(404).json({ message: `Project with ID ${projectId} not found` });

			const relations = await Container.get(ProjectRelationRepository).find({
				where: { projectId },
				relations: ['user', 'role'],
			});

			const members = relations
				.filter((relation) => relation.role)
				.map((relation) => ({
					userId: relation.user.id,
					email: relation.user.email,
					firstName: relation.user.firstName,
					lastName: relation.user.lastName,
					role: relation.role.slug,
				}));

			return res.status(200).json({
				projectId,
				members,
				count: members.length,
			});
		},
	],
};
