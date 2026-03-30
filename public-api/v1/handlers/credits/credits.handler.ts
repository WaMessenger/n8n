import type { AuthenticatedRequest } from '@n8n/db';
import { CreditRepository, PlanRepository, ProjectRepository } from '@n8n/db';
import { Container } from '@n8n/di';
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
			const { planId, projectId, startDate, endDate } = req.body;

			// Validate required fields
			if (!planId) {
				return res.status(400).json({ message: 'planId is required' });
			}
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}
			if (!startDate) {
				return res.status(400).json({ message: 'startDate is required' });
			}
			if (!endDate) {
				return res.status(400).json({ message: 'endDate is required' });
			}

			try {
				// Validate date range
				validateDateRange(startDate, endDate);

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

				// Calculate credits based on plan configuration
				const calculatedCredit = calculatePlanCredits(plan, startDate, endDate);

				// Deactivate existing active credits for this project
				const creditRepository = Container.get(CreditRepository);
				await creditRepository.update({ projectId, isActive: true }, { isActive: false });

				// Create new credit record with calculated credits
				const creditRecord = creditRepository.create({
					credit: calculatedCredit,
					usedCredit: 0,
					startDate: new Date(startDate),
					endDate: new Date(endDate),
					projectId,
					planId: plan.id,
					isActive: true,
				});

				const savedCredit = await creditRepository.save(creditRecord);

				// Reactivate the project since it now has an active plan
				if (project && !project.isActive) {
					project.isActive = true;
					await projectRepository.save(project);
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
						calculatedCredits: calculatedCredit,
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
			const { planId, projectId, startDate, endDate } = req.body;

			// Validate required fields
			if (!planId) {
				return res.status(400).json({ message: 'planId is required' });
			}
			if (!projectId) {
				return res.status(400).json({ message: 'projectId is required' });
			}
			if (!startDate) {
				return res.status(400).json({ message: 'startDate is required' });
			}
			if (!endDate) {
				return res.status(400).json({ message: 'endDate is required' });
			}

			try {
				// Validate date range
				validateDateRange(startDate, endDate);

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

				// Calculate credits based on plan configuration
				const calculatedCredit = calculatePlanCredits(plan, startDate, endDate);

				// Deactivate existing active credits
				const creditRepository = Container.get(CreditRepository);
				await creditRepository.update({ projectId, isActive: true }, { isActive: false });

				// Create renewed credit record
				const creditRecord = creditRepository.create({
					credit: calculatedCredit,
					usedCredit: 0,
					startDate: new Date(startDate),
					endDate: new Date(endDate),
					projectId,
					planId: plan.id,
					isActive: true,
				});

				const savedCredit = await creditRepository.save(creditRecord);

				// Reactivate the project since it now has an active plan
				if (project && !project.isActive) {
					project.isActive = true;
					await projectRepository.save(project);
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
						calculatedCredits: calculatedCredit,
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

				// Find active credit record
				const creditRepository = Container.get(CreditRepository);
				const activeCredit = await creditRepository.findActiveByProjectId(projectId);

				if (!activeCredit) {
					return res.status(404).json({
						message:
							'No active credit record found for this project. Please upgrade or renew your plan first.',
						suggestion: 'Use upgradePlan or renewPlan endpoint to create an active credit record.',
					});
				}

				// Add credit to the active credit record
				const previousCredit = activeCredit.credit;
				activeCredit.credit += credit;
				const updatedCredit = await creditRepository.save(activeCredit);

				// Reactivate the project if it was inactive (in case it was deactivated due to no plan)
				project = await projectRepository.findOneBy({ id: projectId });
				if (project && !project.isActive) {
					project.isActive = true;
					await projectRepository.save(project);
				}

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
