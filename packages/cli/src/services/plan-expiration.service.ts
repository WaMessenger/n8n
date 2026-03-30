import { Logger } from '@n8n/backend-common';
import {
	CreditRepository,
	Credit,
	DbConnection,
	ProjectRelationRepository,
	ProjectRoleHistoryRepository,
	ProjectRelation,
	ProjectRoleHistory,
	Role,
	RoleRepository,
	SharedWorkflowRepository,
} from '@n8n/db';
import { OnLeaderStepdown, OnLeaderTakeover, OnShutdown } from '@n8n/decorators';
import { Service } from '@n8n/di';
import { PROJECT_VIEWER_ROLE_SLUG } from '@n8n/permissions';
import { IsNull, LessThanOrEqual, Not } from '@n8n/typeorm';
import { InstanceSettings } from 'n8n-core';
import axios from 'axios';
import { randomUUID } from 'node:crypto';
import { strict } from 'node:assert';

@Service()
export class PlanExpirationService {
	private expirationCheckInterval: NodeJS.Timeout | undefined;

	private readonly checkIntervalMs = 30 * 1000;
	private readonly jitterRangeMs = 5000;

	constructor(
		private readonly logger: Logger,
		private readonly creditRepository: CreditRepository,
		private readonly projectRelationRepository: ProjectRelationRepository,
		private readonly projectRoleHistoryRepository: ProjectRoleHistoryRepository,
		private readonly roleRepository: RoleRepository,
		private readonly sharedWorkflowRepository: SharedWorkflowRepository,
		private readonly dbConnection: DbConnection,
		private readonly instanceSettings: InstanceSettings,
	) {}

	init() {
		strict(this.instanceSettings.instanceRole !== 'unset', 'Instance role is not set');
		if (this.instanceSettings.isLeader) this.startChecking();
	}

	get isEnabled() {
		return this.instanceSettings.instanceType === 'main' && this.instanceSettings.isLeader;
	}

	@OnLeaderTakeover()
	startChecking() {
		const { connectionState } = this.dbConnection;
		if (!this.isEnabled || !connectionState.migrated) return;

		if (this.expirationCheckInterval) {
			this.logger.warn('Plan expiration check is already running');
			return;
		}

		this.logger.info('Starting plan expiration check service (runs every 30 seconds)');
		void this.checkAndDeactivatePlans();

		const intervalMs = this.withJitter(this.checkIntervalMs);
		this.expirationCheckInterval = setInterval(async () => {
			await this.checkAndDeactivatePlans();
		}, intervalMs);
	}

	@OnLeaderStepdown()
	stopCheckingOnStepdown() {
		this.stopChecking();
	}

	@OnShutdown()
	stopChecking() {
		if (!this.expirationCheckInterval) return;

		clearInterval(this.expirationCheckInterval);
		this.expirationCheckInterval = undefined;
		this.logger.info('Stopped plan expiration check service');
	}

	private async checkAndDeactivatePlans() {
		this.logger.debug('Running plan expiration and over-limit check');

		try {
			const now = new Date();
			const activePlans = await this.creditRepository.find({
				where: { isActive: true },
			});

			let totalDeactivated = 0;

			for (const plan of activePlans) {
				const expired = plan.endDate < now;
				const overLimit = plan.usedCredit >= plan.credit;
				if (!expired && !overLimit) continue;

				const reason = expired ? 'expired' : 'over-limit';
				const deactivated = await this.handlePlanLimitReached(plan, reason);
				if (deactivated) totalDeactivated++;
			}

			this.logger.debug(`Plan expiration check completed. Deactivated ${totalDeactivated} plans.`);
		} catch (error) {
			this.logger.error('Error in plan expiration check', { error });
		}
	}

	private withJitter(baseMs: number) {
		const jitter = Math.floor(Math.random() * this.jitterRangeMs) - this.jitterRangeMs / 2;
		return Math.max(0, baseMs + jitter);
	}

	async checkPlan(planId: number): Promise<{ shouldDeactivate: boolean; reason?: string }> {
		const plan = await this.creditRepository.findOneBy({ id: planId });
		if (!plan || !plan.isActive) return { shouldDeactivate: false };

		const now = new Date();
		if (plan.endDate < now) {
			return {
				shouldDeactivate: true,
				reason: `Plan expired on ${plan.endDate.toISOString()}`,
			};
		}

		if (plan.usedCredit >= plan.credit) {
			return {
				shouldDeactivate: true,
				reason: `Credit limit exceeded: ${plan.usedCredit}/${plan.credit}`,
			};
		}

		return { shouldDeactivate: false };
	}

	async manualCheck() {
		this.logger.info('Manual plan expiration check triggered');
		await this.checkAndDeactivatePlans();
	}

	async handlePlanLimitReached(plan: Credit, reason: 'expired' | 'over-limit') {
		if (!plan.isActive) return false;

		plan.isActive = false;
		await this.creditRepository.save(plan);
		this.logger.info(`Deactivated plan ${plan.id} due to ${reason} for project ${plan.projectId}`);

		await this.deactivateWorkflowsAndStopExecutions(plan.projectId);
		await this.deactivateProjectAccess(plan.projectId);
		return true;
	}

	private async deactivateProjectAccess(projectId: string) {
		try {
			await this.projectRelationRepository.manager.transaction(async (trx) => {
				const roleRepository = trx.getRepository(Role);
				const projectRelationRepository = trx.getRepository(ProjectRelation);
				const projectRoleHistoryRepository = trx.getRepository(ProjectRoleHistory);

				const viewerRole = await roleRepository.findOneBy({ slug: PROJECT_VIEWER_ROLE_SLUG });
				if (!viewerRole) {
					this.logger.error(
						`Project viewer role not found. Cannot downgrade project ${projectId}.`,
					);
					return;
				}

				const relations = await projectRelationRepository.find({
					where: { projectId, role: { slug: Not(PROJECT_VIEWER_ROLE_SLUG) } },
					relations: ['role'],
				});

				if (relations.length > 0) {
					for (const relation of relations) {
						const existingHistory = await projectRoleHistoryRepository.findOne({
							where: {
								projectId,
								userId: relation.userId,
								restoredAt: IsNull(),
							},
							order: { downgradedAt: 'DESC' },
						});
						if (existingHistory) continue;

						await projectRoleHistoryRepository.save({
							id: randomUUID(),
							projectId,
							userId: relation.userId,
							originalRoleSlug: relation.role.slug,
							downgradedAt: new Date(),
							restoredAt: null,
						});
					}

					await projectRelationRepository.update(
						{ projectId, role: { slug: Not(PROJECT_VIEWER_ROLE_SLUG) } },
						{ role: viewerRole },
					);
				}
			});
		} catch (error) {
			this.logger.error(`Error deactivating project access for project ${projectId}`, { error });
		}
	}

	private async deactivateWorkflowsAndStopExecutions(projectId: string) {
		const workflowIds = await this.getProjectWorkflowIds(projectId);
		if (workflowIds.length === 0) return;

		const apiConfig = this.getApiConfig();
		if (!apiConfig) return;

		let stoppedCount = 0;

		for (const workflowId of workflowIds) {
			try {
				await axios.post(
					`${apiConfig.baseUrl}/api/v1/workflows/${workflowId}/deactivate`,
					undefined,
					{ headers: apiConfig.headers },
				);

				await axios.post(
					`${apiConfig.baseUrl}/api/v1/executions/stop`,
					{
						status: ['queued', 'running', 'waiting'],
						workflowId,
					},
					{ headers: apiConfig.headers },
				);

				stoppedCount++;
			} catch (error) {
				this.logger.error(`Error deactivating workflow ${workflowId} or stopping executions`, {
					error,
				});
			}
		}

		this.logger.info(
			`Stopped executions after deactivating workflows [count=${workflowIds.length}, stopped=${stoppedCount}]`,
		);
	}

	private async getProjectWorkflowIds(projectId: string) {
		const sharedWorkflows = await this.sharedWorkflowRepository.find({
			where: { projectId },
			select: ['workflowId'],
		});

		return sharedWorkflows.map((relation) => relation.workflowId);
	}

	private getApiConfig() {
		const apiKey = process.env.N8N_API_KEY;
		const baseUrl = process.env.BASE_URL;

		if (!apiKey || !baseUrl) {
			this.logger.error('Missing N8N_API_KEY or BASE_URL for workflow deactivation');
			return null;
		}

		return {
			baseUrl: baseUrl.replace(/\/+$/, ''),
			headers: {
				'X-N8N-API-KEY': apiKey,
				'Content-Type': 'application/json',
			},
		};
	}

	async getExpirationStats() {
		const now = new Date();

		const totalActivePlans = await this.creditRepository.count({
			where: { isActive: true },
		});

		const expiredButActive = await this.creditRepository.count({
			where: {
				isActive: true,
				endDate: LessThanOrEqual(now),
			},
		});

		const overLimitButActive = await this.creditRepository
			.createQueryBuilder('plan')
			.where('plan.isActive = :isActive', { isActive: true })
			.andWhere('plan.usedCredit >= plan.credit')
			.getCount();

		return {
			totalActivePlans,
			expiredButActive,
			overLimitButActive,
			needsAttention: expiredButActive + overLimitButActive,
		};
	}
}
