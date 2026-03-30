import { Logger } from '@n8n/backend-common';
import { CreditRepository, ProjectRepository, ExecutionRepository } from '@n8n/db';
import { OnLeaderTakeover, OnShutdown } from '@n8n/decorators';
import { Service } from '@n8n/di';
import { DataSource } from '@n8n/typeorm';
import { InstanceSettings } from 'n8n-core';
import { parse } from 'flatted';

@Service()
export class PlanUsageTrackingService {
	private trackingInterval: NodeJS.Timeout | undefined;

	private readonly TRACKING_INTERVAL_MS = 30 * 1000; // 30 seconds in milliseconds

	constructor(
		private readonly logger: Logger,
		private readonly creditRepository: CreditRepository,
		private readonly projectRepository: ProjectRepository,
		private readonly executionRepository: ExecutionRepository,
		private readonly dataSource: DataSource,
		private readonly instanceSettings: InstanceSettings,
	) {
		// Start tracking regardless of leader status for testing
		console.log('PlanUsageTrackingService constructor - isLeader:', this.instanceSettings.isLeader);
		this.startTracking();
	}

	/**
	 * Start the usage tracking cron job when instance becomes leader
	 */
	@OnLeaderTakeover()
	startTracking() {
		if (this.trackingInterval) {
			this.logger.warn('Plan usage tracking is already running');
			return;
		}

		this.logger.info('Starting plan usage tracking service (runs every 30 seconds)');

		// Run immediately on start
		void this.trackUsage();

		// Then run every 30 seconds
		this.trackingInterval = setInterval(async () => {
			await this.trackUsage();
		}, this.TRACKING_INTERVAL_MS);
	}

	/**
	 * Stop the usage tracking cron job on shutdown
	 */
	@OnShutdown()
	stopTracking() {
		if (this.trackingInterval) {
			clearInterval(this.trackingInterval);
			this.trackingInterval = undefined;
			this.logger.info('Stopped plan usage tracking service');
		}
	}

	/**
	 * Main tracking function that runs every hour
	 */
	private async trackUsage() {
		console.log('track usage function run');
		this.logger.info('Running credit usage tracking...');

		try {
			const startTime = new Date();
			const oneHourAgo = new Date(startTime.getTime() - this.TRACKING_INTERVAL_MS);

			// Get all active credit records
			const activePlans = await this.creditRepository.find({
				where: { isActive: true },
			});

			this.logger.info(`Found ${activePlans.length} active plans to track`);

			let totalUpdated = 0;

			for (const plan of activePlans) {
				try {
					// Get the project
					const project = await this.projectRepository.findOne({
						where: { id: plan.projectId },
					});

					if (!project) {
						this.logger.warn(`Project ${plan.projectId} not found for plan ${plan.id}`);
						continue;
					}

					// Count execution nodes for this project in the last hour
					const nodeCount = await this.countExecutionNodes(plan.projectId, oneHourAgo, startTime);

					if (nodeCount > 0) {
						// Update the credit record's used credit
						plan.usedCredit += nodeCount;
						await this.creditRepository.save(plan);

						this.logger.info(
							`Updated plan ${plan.id} for project ${plan.projectId}: added ${nodeCount} nodes, total used: ${plan.usedCredit}/${plan.credit}`,
						);

						totalUpdated++;

						// Check if credit is over limit
						if (plan.usedCredit >= plan.credit) {
							this.logger.warn(
								`Credit record ${plan.id} for project ${plan.projectId} has exceeded credit limit: ${plan.usedCredit}/${plan.credit}`,
							);
							// You can emit an event here to notify the user or take action
						}
					}
				} catch (error) {
					this.logger.error(`Error tracking usage for plan ${plan.id}:`, error);
				}
			}

			this.logger.info(
				`Credit usage tracking completed. Updated ${totalUpdated} records with execution node counts.`,
			);
		} catch (error) {
			this.logger.error('Error in credit usage tracking:', error);
		}
	}

	/**
	 * Count the number of execution nodes for a project in a time range
	 */
	private async countExecutionNodes(
		projectId: string,
		startTime: Date,
		endTime: Date,
	): Promise<number> {
		try {
			// Get all executions for workflows in this project within the time range
			const executions = await this.executionRepository
				.createQueryBuilder('execution')
				.innerJoin('execution.workflow', 'workflow')
				.innerJoin('workflow.shared', 'shared')
				.where('shared.projectId = :projectId', { projectId })
				.andWhere('execution.startedAt BETWEEN :startTime AND :endTime', {
					startTime,
					endTime,
				})
				.andWhere('execution.status IN (:...statuses)', {
					statuses: ['success', 'error', 'crashed'],
				})
				.select('execution.id')
				.getMany();

			if (executions.length === 0) {
				return 0;
			}

			// Count total nodes executed across all executions
			let totalNodes = 0;

			for (const execution of executions) {
				try {
					// Use n8n's execution repository to get execution data properly
					const executionWithData = await this.executionRepository.findSingleExecution(
						execution.id,
						{
							includeData: true,
							unflattenData: true,
						},
					);

					if (executionWithData && executionWithData.data) {
						const data = executionWithData.data;

						// Count executed nodes
						if (data.resultData && data.resultData.runData) {
							const nodeCount = Object.keys(data.resultData.runData).length;
							totalNodes += nodeCount;
						}
					}
				} catch (error) {
					this.logger.error(`Error getting execution data for ${execution.id}:`, error);
				}
			}

			return totalNodes;
		} catch (error) {
			this.logger.error(`Error counting execution nodes for project ${projectId}:`, error);
			return 0;
		}
	}

	/**
	 * Get usage statistics for a project
	 */
	async getProjectUsageStats(projectId: string) {
		const activePlan = await this.creditRepository.findActiveByProjectId(projectId);

		if (!activePlan) {
			return null;
		}

		const remainingCredit = activePlan.credit - activePlan.usedCredit;
		const usagePercentage = (activePlan.usedCredit / activePlan.credit) * 100;

		return {
			planId: activePlan.id,
			totalCredit: activePlan.credit,
			usedCredit: activePlan.usedCredit,
			remainingCredit,
			usagePercentage: Math.round(usagePercentage * 100) / 100,
			startDate: activePlan.startDate,
			endDate: activePlan.endDate,
			isActive: activePlan.isActive,
			isOverLimit: activePlan.usedCredit >= activePlan.credit,
		};
	}

	/**
	 * Manually trigger usage tracking (for testing or manual runs)
	 */
	async manualTrack() {
		this.logger.info('Manual plan usage tracking triggered');
		await this.trackUsage();
	}
}
