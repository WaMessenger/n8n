import type { AuthenticatedRequest } from '@n8n/db';
import {
	CreditRepository,
	PlanRepository,
	ProjectRelationRepository,
	ProjectRoleHistoryRepository,
	ProjectRepository,
	SharedWorkflowRepository,
	WorkflowEntity,
	WorkflowRepository,
} from '@n8n/db';
import { Container } from '@n8n/di';
import { In } from '@n8n/typeorm';
import type { Response } from 'express';

import { BadRequestError } from '@/errors/response-errors/bad-request.error';
import { NotFoundError } from '@/errors/response-errors/not-found.error';
import { PlanUsageTrackingService } from '@/services/plan-usage-tracking.service';
import { PlanExpirationService } from '@/services/plan-expiration.service';

import { apiKeyHasScopeWithGlobalScopeFallback } from '../../shared/middlewares/global.middleware';

// Helper functions
function validateDateRange(startDate: string, endDate: string): void {
	const start = new Date(startDate);
	const end = new Date(endDate);

	if (isNaN(start.getTime()) || isNaN(end.getTime())) {
		throw new BadRequestError('Invalid date format. Use YYYY-MM-DD format.');
	}

	if (end <= start) {
		throw new BadRequestError('endDate must be after startDate');
	}
}

function calculatePlanCredits(
	plan: { credit: number; cycle: number },
	startDate: string,
	endDate: string,
): number {
	const start = new Date(startDate);
	const end = new Date(endDate);
	const days = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

	// Calculate credits based on plan cycle (days)
	const cycles = Math.ceil(days / plan.cycle);
	return plan.credit * cycles;
}

async function upsertProjectCredit(params: {
	projectId: string;
	creditDelta: number;
	startDate: Date;
	endDate: Date;
	planId: number;
}) {
	const creditRepository = Container.get(CreditRepository);
	const activeCredit = await creditRepository.findActiveByProjectId(params.projectId);
	const existingCredit =
		activeCredit ??
		(await creditRepository.findOne({
			where: { projectId: params.projectId },
			order: { createdAt: 'DESC' },
		}));

	if (existingCredit) {
		existingCredit.credit += params.creditDelta;
		existingCredit.endDate = new Date(
			existingCredit.endDate.getTime() + (params.endDate.getTime() - params.startDate.getTime()),
		);
		existingCredit.planId = params.planId;
		existingCredit.isActive = true;
		return await creditRepository.save(existingCredit);
	}

	const creditRecord = creditRepository.create({
		credit: params.creditDelta,
		usedCredit: 0,
		startDate: params.startDate,
		endDate: params.endDate,
		projectId: params.projectId,
		planId: params.planId,
		isActive: true,
	});

	return await creditRepository.save(creditRecord);
}

async function renewProjectCredit(params: {
	projectId: string;
	planCredits: number;
	planDurationMs: number;
	planId: number;
	now: Date;
}) {
	const creditRepository = Container.get(CreditRepository);
	const activeCredit = await creditRepository.findActiveByProjectId(params.projectId);
	const existingCredit =
		activeCredit ??
		(await creditRepository.findOne({
			where: { projectId: params.projectId },
			order: { createdAt: 'DESC' },
		}));

	const usedCredits = Math.max(existingCredit?.usedCredit ?? 0, 0);
	const totalCredits = Math.max(existingCredit?.credit ?? 0, 0);
	const availableCredits = Math.max(totalCredits - usedCredits, 0);
	const expirationDate = existingCredit?.endDate ?? null;
	const isExpired = !expirationDate || expirationDate.getTime() < params.now.getTime();

	let nextStartDate = existingCredit?.startDate ?? params.now;
	let nextEndDate = expirationDate ?? params.now;
	let nextTotalCredits = totalCredits;
	let nextUsedCredits = usedCredits;

	if (isExpired) {
		nextUsedCredits = 0;
		nextTotalCredits = Math.max(params.planCredits, 0);
		nextStartDate = params.now;
		nextEndDate = new Date(params.now.getTime() + params.planDurationMs);
	} else if (availableCredits <= 0) {
		nextTotalCredits = nextUsedCredits + Math.max(params.planCredits, 0);
		nextEndDate = new Date(expirationDate.getTime() + params.planDurationMs);
	} else {
		nextTotalCredits = nextTotalCredits + Math.max(params.planCredits, 0);
		nextEndDate = new Date(expirationDate.getTime() + params.planDurationMs);
	}

	if (existingCredit) {
		existingCredit.credit = nextTotalCredits;
		existingCredit.usedCredit = nextUsedCredits;
		existingCredit.startDate = nextStartDate;
		existingCredit.endDate = nextEndDate;
		existingCredit.planId = params.planId;
		existingCredit.isActive = true;
		return await creditRepository.save(existingCredit);
	}

	const creditRecord = creditRepository.create({
		credit: nextTotalCredits,
		usedCredit: nextUsedCredits,
		startDate: nextStartDate,
		endDate: nextEndDate,
		projectId: params.projectId,
		planId: params.planId,
		isActive: true,
	});

	return await creditRepository.save(creditRecord);
}

async function upgradeProjectCredit(params: {
	projectId: string;
	newPlanId: number;
	newPlanCredits: number;
}) {
	const creditRepository = Container.get(CreditRepository);
	const activeCredit = await creditRepository.findActiveByProjectId(params.projectId);
	if (!activeCredit) return null;

	const planRepository = Container.get(PlanRepository);
	const currentPlan =
		activeCredit.planId !== null
			? await planRepository.findOneBy({ id: activeCredit.planId })
			: null;

	const currentPlanCredits = Math.max(currentPlan?.credit ?? 0, 0);
	const newPlanCredits = Math.max(params.newPlanCredits ?? 0, 0);
	const creditDiff = Math.max(newPlanCredits - currentPlanCredits, 0);

	const usedCredits = Math.max(activeCredit.usedCredit ?? 0, 0);
	const totalCredits = Math.max(activeCredit.credit ?? 0, 0);

	const nextTotalCredits = Math.max(totalCredits + creditDiff, usedCredits);

	activeCredit.credit = nextTotalCredits;
	activeCredit.usedCredit = usedCredits;
	activeCredit.planId = params.newPlanId;
	activeCredit.isActive = true;

	return await creditRepository.save(activeCredit);
}

async function restoreProjectAccess(projectId: string): Promise<void> {
	const projectRoleHistoryRepository = Container.get(ProjectRoleHistoryRepository);
	const projectRelationRepository = Container.get(ProjectRelationRepository);
	const sharedWorkflowRepository = Container.get(SharedWorkflowRepository);
	const workflowRepository = Container.get(WorkflowRepository);

	const pendingRestorations = await projectRoleHistoryRepository.getPendingRestorations(projectId);
	for (const record of pendingRestorations) {
		await projectRelationRepository.update(
			{ projectId, userId: record.userId },
			{ role: { slug: record.originalRoleSlug } },
		);
		await projectRoleHistoryRepository.markAsRestored(projectId, record.userId);
	}

	const sharedWorkflows = await sharedWorkflowRepository.find({
		where: { projectId },
		select: ['workflowId'],
	});
	const workflowIds = sharedWorkflows.map((relation) => relation.workflowId);
	if (workflowIds.length === 0) return;

	await workflowRepository
		.createQueryBuilder()
		.update(WorkflowEntity)
		.set({ active: true, activeVersionId: () => 'versionId' })
		.where({ id: In(workflowIds) })
		.execute();
}

type UpgradePlan = AuthenticatedRequest<
	{},
	{},
	{
		planId: string;
		projectId: string;
		startDate: string;
		endDate: string;
	}
>;

type RenewPlan = AuthenticatedRequest<
	{},
	{},
	{
		planId: string;
		projectId: string;
		startDate: string;
		endDate: string;
	}
>;

type BuyCredit = AuthenticatedRequest<
	{},
	{},
	{
		projectId: string;
		credit: number;
	}
>;

type GetUsage = AuthenticatedRequest<{ projectId: string }, {}, {}>;

export default {
	upgradePlan: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: UpgradePlan, res: Response) => {
			const { planId, projectId } = req.body;

			// Validate required fields
			if (!planId) {
				return res.status(400).json({ message: 'planId is required' });
			}
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Get plan details and calculate credits
				const planRepository = Container.get(PlanRepository);
				const plan = await planRepository.findOneBy({ id: parseInt(planId) });
				if (!plan) {
					return res.status(404).json({ message: `Plan with ID ${planId} not found` });
				}

				const savedCredit = await upgradeProjectCredit({
					projectId,
					newPlanId: plan.id,
					newPlanCredits: plan.credit,
				});

				if (!savedCredit) {
					return res.status(404).json({
						message: 'No active credit record found for this project. Use renewPlan first.',
					});
				}

				return res.status(201).json({
					id: savedCredit.id,
					credit: savedCredit.credit,
					usedCredit: savedCredit.usedCredit,
					startDate: savedCredit.startDate,
					endDate: savedCredit.endDate,
					projectId: savedCredit.projectId,
					isActive: savedCredit.isActive,
					createdAt: savedCredit.createdAt,
					updatedAt: savedCredit.updatedAt,
					planInfo: {
						planId: plan.id,
						planName: plan.name,
						baseCredits: plan.credit,
						cycle: plan.cycle,
						calculatedCredits: plan.credit,
					},
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	renewPlan: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: RenewPlan, res: Response) => {
			const { projectId } = req.body;
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}
			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				const creditRepository = Container.get(CreditRepository);
				const activeCredit = await creditRepository.findLatestByProjectId(projectId);
				// Get plan details and calculate credits
				if (!activeCredit || !activeCredit.planId) {
					return res.status(404).json({ message: 'Service not found' });
				}
				const planRepository = Container.get(PlanRepository);
				const plan = await planRepository.findOneBy({ id: activeCredit.planId });
				if (!plan) {
					return res
						.status(404)
						.json({ message: `Plan with ID ${activeCredit?.planId} not found` });
				}
				const planDurationMs = plan.cycle * 24 * 60 * 60 * 1000;

				const existingCredit =
					activeCredit ??
					(await creditRepository.findOne({
						where: { projectId },
						order: { createdAt: 'DESC' },
					}));

				const now = new Date();
				const usedCredits = Math.max(existingCredit?.usedCredit ?? 0, 0);
				const totalCredits = Math.max(existingCredit?.credit ?? 0, 0);
				const availableCredits = Math.max(totalCredits - usedCredits, 0);
				const expirationDate = existingCredit?.endDate ?? null;
				const wasExpired = !expirationDate || expirationDate.getTime() < now.getTime();
				const wasOverLimit = !wasExpired && availableCredits <= 0;

				const savedCredit = await renewProjectCredit({
					projectId,
					planCredits: plan.credit,
					planDurationMs,
					planId: plan.id,
					now,
				});

				if (wasExpired || wasOverLimit) {
					await restoreProjectAccess(projectId);
				}

				return res.status(201).json({
					id: savedCredit.id,
					credit: savedCredit.credit,
					usedCredit: savedCredit.usedCredit,
					startDate: savedCredit.startDate,
					endDate: savedCredit.endDate,
					projectId: savedCredit.projectId,
					isActive: savedCredit.isActive,
					createdAt: savedCredit.createdAt,
					updatedAt: savedCredit.updatedAt,
					planInfo: {
						planId: plan.id,
						planName: plan.name,
						baseCredits: plan.credit,
						cycle: plan.cycle,
						calculatedCredits: plan.credit,
					},
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	buyCredit: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:create' }),
		async (req: BuyCredit, res: Response) => {
			const { projectId, credit } = req.body;

			// Validate required fields
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}
			if (!credit || credit <= 0) {
				return res.status(400).json({ message: 'credit must be a positive number' });
			}

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				let project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				const now = new Date();
				// Find latest credit record (even if inactive) and ensure not expired
				const creditRepository = Container.get(CreditRepository);
				const activeCredit = await creditRepository.findLatestByProjectId(projectId);

				if (!activeCredit || activeCredit.endDate.getTime() < now.getTime()) {
					return res.status(404).json({
						message:
							'No valid (non-expired) credit record found for this project. Please renew your plan first.',
						suggestion: 'Use renewPlan endpoint to create or extend a valid credit record.',
					});
				}

				const usedCredits = Math.max(activeCredit.usedCredit ?? 0, 0);
				const totalCredits = Math.max(activeCredit.credit ?? 0, 0);
				const availableCredits = Math.max(totalCredits - usedCredits, 0);
				const wasOverLimit = availableCredits <= 0;

				// Add credit to the active credit record
				if (wasOverLimit && !activeCredit.isActive) {
					await restoreProjectAccess(projectId);
				}
				const previousCredit = activeCredit.credit;
				activeCredit.credit += credit;
				activeCredit.isActive = true;
				const updatedCredit = await creditRepository.save(activeCredit);

				return res.status(200).json({
					id: updatedCredit.id,
					credit: updatedCredit.credit,
					usedCredit: updatedCredit.usedCredit,
					startDate: updatedCredit.startDate,
					endDate: updatedCredit.endDate,
					projectId: updatedCredit.projectId,
					isActive: updatedCredit.isActive,
					createdAt: updatedCredit.createdAt,
					updatedAt: updatedCredit.updatedAt,
					transactionInfo: {
						previousCredit,
						addedCredit: credit,
						newTotalCredit: updatedCredit.credit,
						remainingCredit: updatedCredit.credit - updatedCredit.usedCredit,
					},
				});
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	getUsage: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:read' }),
		async (req: GetUsage, res: Response) => {
			const { projectId } = req.params;

			try {
				// Verify the project exists
				const projectRepository = Container.get(ProjectRepository);
				const project = await projectRepository.findOneBy({ id: projectId });
				if (!project) {
					return res.status(404).json({ message: `Project with ID ${projectId} not found` });
				}

				// Get usage statistics
				const usageTrackingService = Container.get(PlanUsageTrackingService);
				const stats = await usageTrackingService.getProjectUsageStats(projectId);

				if (!stats) {
					return res.status(404).json({ message: 'No active plan found for this project' });
				}

				return res.status(200).json(stats);
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
	getExpirationStats: [
		apiKeyHasScopeWithGlobalScopeFallback({ scope: 'user:read' }),
		async (_req: AuthenticatedRequest, res: Response) => {
			try {
				const expirationService = Container.get(PlanExpirationService);
				const stats = await expirationService.getExpirationStats();

				return res.status(200).json(stats);
			} catch (error) {
				if (error instanceof BadRequestError || error instanceof NotFoundError) {
					return res.status(error.httpStatusCode).json({ message: error.message });
				}
				throw error;
			}
		},
	],
};
