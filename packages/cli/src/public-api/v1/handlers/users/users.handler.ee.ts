import { InviteUsersRequestDto, RoleChangeRequestDto } from '@n8n/api-types';
import type { AuthenticatedRequest, Plan } from '@n8n/db';
import {
	CreditRepository,
	PlanRepository,
	ProjectRelationRepository,
	ProjectRepository,
	UserRepository,
} from '@n8n/db';
import { Container } from '@n8n/di';
import type { AssignableProjectRole } from '@n8n/permissions';
import type express from 'express';
import type { Response } from 'express';
import { randomString } from 'n8n-workflow';
import validator from 'validator';

import { InvitationController } from '@/controllers/invitation.controller';
import { UsersController } from '@/controllers/users.controller';
import { EventService } from '@/events/event.service';
import type { UserRequest } from '@/requests';
import { PasswordUtility } from '@/services/password.utility';
import { ProjectService } from '@/services/project.service.ee';

import { clean, getAllUsersAndCount, getUser } from './users.service.ee';
import {
	apiKeyHasScopeWithGlobalScopeFallback,
	isLicensed,
	validCursor,
	validLicenseWithUserQuota,
} from '../../shared/middlewares/global.middleware';
import { encodeNextCursor } from '../../shared/services/pagination.service';

type Create = AuthenticatedRequest<{}, {}, InviteUsersRequestDto>;
type Delete = UserRequest.Delete;
type ChangeRole = AuthenticatedRequest<{ id: string }, {}, RoleChangeRequestDto, {}>;
type GetUserProjects = AuthenticatedRequest<{ id: string }, {}, {}>;
type CreateWithService = AuthenticatedRequest<
	{},
	{},
	{
		email: string;
		planId?: number | string;
		firstName?: string;
		lastName?: string;
		projectId?: string;
		role?: string;
	}
>;

function normalizeProjectRole(inputRole?: string): AssignableProjectRole {
	if (!inputRole) return 'project:viewer';
	if (inputRole === 'project:owner') return 'project:admin';
	if (inputRole === 'project:admin') return 'project:admin';
	if (inputRole === 'project:editor') return 'project:editor';
	if (inputRole === 'project:viewer') return 'project:viewer';
	return 'project:viewer';
}

export default {
	getUser: [
		validLicenseWithUserQuota,
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:read' }),
		async (req: UserRequest.Get, res: express.Response) => {
			const { includeRole = false } = req.query;
			const { id } = req.params;

			const user = await getUser({ withIdentifier: id, includeRole });

			if (!user) {
				return res.status(404).json({
					message: `Could not find user with id: ${id}`,
				});
			}

			Container.get(EventService).emit('user-retrieved-user', {
				userId: req.user.id,
				publicApi: true,
			});

			return res.json(clean(user, { includeRole }));
		},
	],
	getUsers: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:list' }),
		validLicenseWithUserQuota,
		validCursor,
		async (req: UserRequest.Get, res: express.Response) => {
			const { offset = 0, limit = 100, includeRole = false, projectId } = req.query;

			const _in = projectId
				? await Container.get(ProjectRelationRepository).findUserIdsByProjectId(projectId)
				: undefined;

			const [users, count] = await getAllUsersAndCount({
				includeRole,
				limit,
				offset,
				in: _in,
			});

			Container.get(EventService).emit('user-retrieved-all-users', {
				userId: req.user.id,
				publicApi: true,
			});

			return res.json({
				data: clean(users, { includeRole }),
				nextCursor: encodeNextCursor({
					offset,
					limit,
					numberOfTotalRecords: count,
				}),
			});
		},
	],
	getUserProjects: [
		validLicenseWithUserQuota,
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:read' }),
		async (req: GetUserProjects, res: Response) => {
			const { id } = req.params;

			const user = await getUser({ withIdentifier: id, includeRole: false });
			if (!user) {
				return res.status(404).json({
					message: `Could not find user with id: ${id}`,
				});
			}

			const relations = await Container.get(ProjectRelationRepository).find({
				where: { userId: user.id },
				relations: { project: true, role: true },
			});

			const projects = relations.map((relation) => ({
				projectId: relation.projectId,
				name: relation.project?.name ?? null,
				type: relation.project?.type ?? null,
				role: relation.role?.slug ?? null,
			}));

			return res.json({
				userId: user.id,
				data: projects,
			});
		},
	],
	createUser: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: Create, res: Response) => {
			const { data, error } = InviteUsersRequestDto.safeParse(req.body);
			if (error) {
				return res.status(400).json(error.errors[0]);
			}

			const usersInvited = await Container.get(InvitationController).inviteUser(
				req,
				res,
				data as InviteUsersRequestDto,
			);
			return res.status(201).json(usersInvited);
		},
	],
	createUserWithService: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: CreateWithService, res: Response) => {
			const { email, firstName, lastName, projectId, planId } = req.body;

			if (!email || !validator.isEmail(email)) {
				return res.status(400).json({ message: 'A valid email is required' });
			}

			const userRepository = Container.get(UserRepository);
			const existingUser = await userRepository.findOneBy({ email });
			if (existingUser) {
				return res.status(409).json({ message: `User with email ${email} already exists` });
			}

			let plan: Plan | null = null;
			if (planId !== undefined) {
				const numericPlanId = typeof planId === 'string' ? Number.parseInt(planId, 10) : planId;
				if (!Number.isInteger(numericPlanId) || numericPlanId <= 0) {
					return res.status(400).json({ message: 'planId must be a positive integer' });
				}

				const planRepository = Container.get(PlanRepository);
				plan = await planRepository.findOneBy({ id: numericPlanId });
				if (!plan) {
					return res.status(404).json({ message: `Plan with ID ${planId} not found` });
				}
			}

			const generatedPassword = randomString(18);
			const passwordHash = await Container.get(PasswordUtility).hash(generatedPassword);
			const { user, project } = await userRepository.createUserWithProject({
				email,
				password: passwordHash,
				firstName,
				lastName,
				isPending: false,
				role: { slug: 'global:member' },
			});

			if (plan) {
				const creditRepository = Container.get(CreditRepository);
				const startDate = new Date();
				const endDate = new Date(startDate.getTime() + plan.cycle * 24 * 60 * 60 * 1000);

				const creditRecord = creditRepository.create({
					credit: plan.credit,
					usedCredit: 0,
					startDate,
					endDate,
					projectId: project.id,
					planId: plan.id,
					isActive: true,
				});

				await creditRepository.save(creditRecord);
			}

			let assignedProjectId: string | undefined;
			if (projectId) {
				const projectRepository = Container.get(ProjectRepository);
				const targetProject = await projectRepository.findOneBy({ id: projectId });
				if (!targetProject) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				const projectRole = normalizeProjectRole(req.body.role);
				const projectService = Container.get(ProjectService);
				await projectService.addUser(projectId, { userId: user.id, role: projectRole });
				assignedProjectId = projectId;
			}

			return res.status(201).json({
				success: true,
				userId: user.id,
				email: user.email,
				firstName: user.firstName,
				lastName: user.lastName,
				personalProjectId: project.id,
				role: assignedProjectId ? normalizeProjectRole(req.body.role) : undefined,
				planId: planId ?? null,
				password: generatedPassword,
				message: 'User created with personal project successfully',
			});
		},
	],
	deleteUser: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:delete' }),
		async (req: Delete, res: Response) => {
			await Container.get(UsersController).deleteUser(req);

			return res.status(204).send();
		},
	],
	changeRole: [
		isLicensed('feat:advancedPermissions'),
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:changeRole' }),
		async (req: ChangeRole, res: Response) => {
			const validation = RoleChangeRequestDto.safeParse(req.body);
			if (validation.error) {
				return res.status(400).json({
					message: validation.error.errors[0],
				});
			}

			await Container.get(UsersController).changeGlobalRole(
				req,
				res,
				validation.data,
				req.params.id,
			);

			return res.status(204).send();
		},
	],
};
