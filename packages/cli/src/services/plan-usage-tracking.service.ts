import { Logger } from '@n8n/backend-common';
import { CreditRepository, DbConnection, ExecutionRepository, ProjectRepository } from '@n8n/db';
import { OnLeaderStepdown, OnLeaderTakeover, OnShutdown } from '@n8n/decorators';
import { Service } from '@n8n/di';
import { InstanceSettings } from 'n8n-core';
import { strict } from 'node:assert';

import { PlanExpirationService } from '@/services/plan-expiration.service';

@Service()
export class PlanUsageTrackingService {
	private trackingInterval: NodeJS.Timeout | undefined;

	private readonly trackingIntervalMs = 30 * 1000;
	private readonly jitterRangeMs = 5000;

	constructor(
		private readonly logger: Logger,
		private readonly creditRepository: CreditRepository,
		private readonly projectRepository: ProjectRepository,
		private readonly executionRepository: ExecutionRepository,
		private readonly dbConnection: DbConnection,
		private readonly instanceSettings: InstanceSettings,
		private readonly planExpirationService: PlanExpirationService,
	) {}

	init() {
		strict(this.instanceSettings.instanceRole !== 'unset', 'Instance role is not set');
		if (this.instanceSettings.isLeader) this.startTracking();
	}

	get isEnabled() {
		return this.instanceSettings.instanceType === 'main' && this.instanceSettings.isLeader;
	}

	@OnLeaderTakeover()
	startTracking() {
		const { connectionState } = this.dbConnection;
		if (!this.isEnabled || !connectionState.migrated) return;

		if (this.trackingInterval) {
			this.logger.warn('Plan usage tracking is already running');
			return;
		}

		this.logger.info('Starting plan usage tracking service (runs every 30 seconds)');
		void this.trackUsage();

		const intervalMs = this.withJitter(this.trackingIntervalMs);
		this.trackingInterval = setInterval(async () => {
			await this.trackUsage();
		}, intervalMs);
	}

	@OnLeaderStepdown()
	stopTrackingOnStepdown() {
		this.stopTracking();
	}

	@OnShutdown()
	stopTracking() {
		if (!this.trackingInterval) return;

		clearInterval(this.trackingInterval);
		this.trackingInterval = undefined;
		this.logger.info('Stopped plan usage tracking service');
	}

	private async trackUsage() {
		this.logger.debug('Running credit usage tracking');

		try {
			const endTime = new Date();
			const startTime = new Date(endTime.getTime() - this.trackingIntervalMs);

			const activePlans = await this.creditRepository.find({
				where: { isActive: true },
			});

			let totalUpdated = 0;

			for (const plan of activePlans) {
				try {
					const project = await this.projectRepository.findOneBy({ id: plan.projectId });
					if (!project) {
						this.logger.warn(`Project ${plan.projectId} not found for plan ${plan.id}`);
						continue;
					}

					const nodeCount = await this.countExecutionNodes(plan.projectId, startTime, endTime);
					if (nodeCount <= 0) continue;

					plan.usedCredit += nodeCount;
					await this.creditRepository.save(plan);
					totalUpdated++;

					if (plan.usedCredit >= plan.credit) {
						await this.planExpirationService.handlePlanLimitReached(plan, 'over-limit');
					}
				} catch (error) {
					this.logger.error(`Error tracking usage for plan ${plan.id}`, { error });
				}
			}

			this.logger.debug(`Credit usage tracking completed. Updated ${totalUpdated} records.`);
		} catch (error) {
			this.logger.error('Error in credit usage tracking', { error });
		}
	}

	private withJitter(baseMs: number) {
		const jitter = Math.floor(Math.random() * this.jitterRangeMs) - this.jitterRangeMs / 2;
		return Math.max(0, baseMs + jitter);
	}

	private async countExecutionNodes(
		projectId: string,
		startTime: Date,
		endTime: Date,
	): Promise<number> {
		try {
			const executions = await this.executionRepository
				.createQueryBuilder('execution')
				.innerJoin('execution.workflow', 'workflow')
				.innerJoin('workflow.shared', 'shared')
				.where('shared.projectId = :projectId', { projectId })
				.andWhere(
					'COALESCE(execution.stoppedAt, execution.startedAt) BETWEEN :startTime AND :endTime',
					{
						startTime,
						endTime,
					},
				)
				.andWhere('execution.status IN (:...statuses)', {
					statuses: ['success', 'error', 'crashed'],
				})
				.select('execution.id')
				.getMany();

			if (executions.length === 0) return 0;

			let totalNodes = 0;
			for (const execution of executions) {
				try {
					const executionWithData = await this.executionRepository.findSingleExecution(
						execution.id,
						{
							includeData: true,
							unflattenData: true,
						},
					);

					const runData = executionWithData?.data?.resultData?.runData;
					if (runData) totalNodes += Object.keys(runData).length;
				} catch (error) {
					this.logger.error(`Error getting execution data for ${execution.id}`, { error });
				}
			}

			return totalNodes;
		} catch (error) {
			this.logger.error(`Error counting execution nodes for project ${projectId}`, { error });
			return 0;
		}
	}

	async getProjectUsageStats(projectId: string) {
		const latestPlan = await this.creditRepository.findLatestByProjectId(projectId);
		if (!latestPlan) return null;

		const remainingCredit = latestPlan.credit - latestPlan.usedCredit;
		const usagePercentage =
			latestPlan.credit > 0 ? (latestPlan.usedCredit / latestPlan.credit) * 100 : 0;

		return {
			planId: latestPlan.id,
			totalCredit: latestPlan.credit,
			usedCredit: latestPlan.usedCredit,
			remainingCredit,
			usagePercentage: Math.round(usagePercentage * 100) / 100,
			startDate: latestPlan.startDate,
			endDate: latestPlan.endDate,
			isActive: latestPlan.isActive,
			isOverLimit: latestPlan.usedCredit >= latestPlan.credit,
		};
	}

	async manualTrack() {
		this.logger.info('Manual plan usage tracking triggered');
		await this.trackUsage();
	}
}
