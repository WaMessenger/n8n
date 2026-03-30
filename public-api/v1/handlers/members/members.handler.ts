import type { AuthenticatedRequest } from '@n8n/db';
import {
	ProjectRelationRepository,
	ProjectRepository,
	ProjectRoleHistoryRepository,
	UserRepository,
	GLOBAL_MEMBER_ROLE,
} from '@n8n/db';
import { Container } from '@n8n/di';
import type { Response } from 'express';

import { BadRequestError } from '@/errors/response-errors/bad-request.error';
import { NotFoundError } from '@/errors/response-errors/not-found.error';
import { ProjectService } from '@/services/project.service.ee';
import { UserService } from '@/services/user.service';
import { UserManagementMailer } from '@/user-management/email';
import type { UserRequest } from '@/requests';
import { apiKeyHasScopeWithGlobalScopeFallback } from '../../shared/middlewares/global.middleware';

type AddMember = AuthenticatedRequest<
	{},
	{},
	{
		projectId: string;
		email: string;
		role: string;
		globalRole?: string;
	}
>;

type UpdateMember = AuthenticatedRequest<
	{ projectId: string; userId: string },
	{},
	{
		role: string;
	}
>;

type DeleteMember = AuthenticatedRequest<{ projectId: string; userId: string }, {}, {}>;

type ListMembers = AuthenticatedRequest<{ projectId: string }, {}, {}>;

export default {
	addMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: AddMember, res: Response) => {
			const { projectId, email, role } = req.body;

			// Validate required fields
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}
			if (!email) {
				return res.status(400).json({ message: 'email is required' });
			}
			if (!role) {
				return res.status(400).json({ message: 'role is required' });
			}

			// Validate role format
			const validRoles = ['project:personalOwner', 'project:editor', 'project:viewer'];
			if (!validRoles.includes(role)) {
				return res.status(400).json({
					message: `Invalid role. Must be one of: ${validRoles.join(', ')}`,
				});
			}

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Create or load user (without personal project - only relate to target project)
				const userRepository = Container.get(UserRepository);
				let user = await userRepository.findOne({ where: { email }, relations: ['role'] });
				if (!user) {
					const newUser = userRepository.create({
						email,
						role: GLOBAL_MEMBER_ROLE,
					});
					user = await userRepository.save(newUser);
				}
				project.creatorId = user.id; // Set creatorId to ensure project has an owner
				await projectRepository.save(project); // Ensure project is saved before creating relation
				if (!user?.id) {
					return res.status(500).json({ message: 'Failed to create or load user' });
				}

				// Add user to project
				const projectService = Container.get(ProjectService);
				await projectService.addUser(projectId, { userId: user.id, role: role as any });

				// Send invitation email
				const mailer = Container.get(UserManagementMailer);
				const inviteAcceptUrl = `${req.protocol}://${req.get('host')}/signup?inviterId=${req.user.id}&inviteeId=${user.id}&projectId=${projectId}`;
				console.log(inviteAcceptUrl);
				const emailResult = await mailer.invite({ email: user.email, inviteAcceptUrl });
				console.log('Invitation email result:', emailResult);

				return res.status(201).json({
					success: true,
					userId: user.id,
					email: user.email,
					firstName: user.firstName,
					lastName: user.lastName,
					projectId,
					role,
					inviteAcceptUrl,
					message: 'Member created/loaded and added to project successfully',
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				// Handle duplicate member error
				if (error instanceof Error && error.message.includes('already')) {
					return res.status(409).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	updateMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: UpdateMember, res: Response) => {
			const { projectId, userId } = req.params;
			const { role } = req.body;

			// Validate required fields
			if (!role) {
				return res.status(400).json({ message: 'role is required' });
			}

			// Validate role format
			const validRoles = ['project:admin', 'project:editor', 'project:viewer'];
			if (!validRoles.includes(role)) {
				return res.status(400).json({
					message: `Invalid role. Must be one of: ${validRoles.join(', ')}`,
				});
			}

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					console.log('hello world');
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Verify the user exists
				const userRepository = Container.get(UserRepository);
				const user = await userRepository.findOneBy({ id: userId });
				if (!user) {
					return res.status(404).json({ message: `User with ID ${userId} not found` });
				}

				// Update project relation
				const projectRelationRepository = Container.get(ProjectRelationRepository);
				const projectRoleHistoryRepository = Container.get(ProjectRoleHistoryRepository);

				const relation = await projectRelationRepository.findOne({
					where: { projectId, userId },
					relations: ['role'],
				});

				if (!relation) {
					return res.status(404).json({
						message: `User is not a member of this project`,
					});
				}

				// Store the old role for history tracking
				const oldRole = relation.role.slug;

				// Update the role
				await projectRelationRepository.update(
					{ projectId, userId },
					{ role: { slug: role } as any },
				);

				// Manual role changes should clear any pending automatic restoration
				// This respects the admin's explicit decision over automatic plan-based restoration
				await projectRoleHistoryRepository.markAsRestored(projectId, userId);

				return res.status(200).json({
					success: true,
					userId,
					projectId,
					role,
					oldRole,
					message: 'Member role updated successfully',
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	deleteMember: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:delete' }),
		async (req: DeleteMember, res: Response) => {
			const { projectId, userId } = req.params;

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Verify the user exists
				const userRepository = Container.get(UserRepository);
				const user = await userRepository.findOneBy({ id: userId });
				if (!user) {
					return res.status(404).json({ message: `User with ID ${userId} not found` });
				}

				// Remove user from project
				const projectRelationRepository = Container.get(ProjectRelationRepository);
				const result = await projectRelationRepository.delete({ projectId, userId });

				if (result.affected === 0) {
					return res.status(404).json({
						message: `User is not a member of this project`,
					});
				}

				// Check if user has other project relations
				const remainingRelations = await projectRelationRepository.count({
					where: { userId },
				});

				// If user has no other project relations, delete them from user table
				if (remainingRelations === 0) {
					const userRepository = Container.get(UserRepository);
					await userRepository.delete({ id: userId });
				}

				return res.status(200).json({
					success: true,
					message:
						remainingRelations === 0
							? 'Member removed and deleted from system successfully'
							: 'Member removed from project successfully',
					userId,
					projectId,
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	listMembers: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:list' }),
		async (req: ListMembers, res: Response) => {
			const { projectId } = req.params;

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Get all project relations
				const projectRelationRepository = Container.get(ProjectRelationRepository);
				const relations = await projectRelationRepository.find({
					where: { projectId },
					relations: ['user', 'role'],
				});

				const userService = Container.get(UserService);
				const members = await Promise.all(
					relations
						.filter((relation) => relation.role)
						.map(async (relation) => {
							const publicUser = await userService.toPublic(relation.user);
							return {
								userId: relation.user.id,
								email: relation.user.email,
								firstName: relation.user.firstName,
								lastName: relation.user.lastName,
								role: relation.role.slug,
								...publicUser,
							};
						}),
				);

				return res.status(200).json({
					projectId,
					members,
					count: members.length,
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
};
