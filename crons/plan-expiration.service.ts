import { Logger } from '@n8n/backend-common';
import { CreditRepository } from '@n8n/db';
import { OnLeaderTakeover, OnShutdown } from '@n8n/decorators';
import { Service } from '@n8n/di';
import { InstanceSettings } from 'n8n-core';
import { LessThanOrEqual } from '@n8n/typeorm';

@Service()
export class PlanExpirationService {
	private expirationCheckInterval: NodeJS.Timeout | undefined;

	private readonly CHECK_INTERVAL_MS = 30 * 1000; // 30 seconds in milliseconds

	constructor(
		private readonly logger: Logger,
		private readonly creditRepository: CreditRepository,
		private readonly instanceSettings: InstanceSettings,
	) {
		// Start checking regardless of leader status for testing
		console.log('PlanExpirationService constructor - isLeader:', this.instanceSettings.isLeader);
		this.startChecking();
	}

	/**
	 * Start the plan expiration check cron job when instance becomes leader
	 */
	@OnLeaderTakeover()
	startChecking() {
		if (this.expirationCheckInterval) {
			this.logger.warn('Plan expiration check is already running');
			return;
		}

		this.logger.info('Starting plan expiration check service (runs every 30 seconds)');

		// Run immediately on start
		void this.checkAndDeactivatePlans();

		// Then run every 30 seconds
		this.expirationCheckInterval = setInterval(async () => {
			await this.checkAndDeactivatePlans();
		}, this.CHECK_INTERVAL_MS);
	}

	/**
	 * Stop the plan expiration check cron job on shutdown
	 */
	@OnShutdown()
	stopChecking() {
		if (this.expirationCheckInterval) {
			clearInterval(this.expirationCheckInterval);
			this.expirationCheckInterval = undefined;
			this.logger.info('Stopped plan expiration check service');
		}
	}

	/**
	 * Main function that checks and deactivates expired or over-limit plans
	 */
	private async checkAndDeactivatePlans() {
		console.log('check and deactivate plans run');
		this.logger.info('Running plan expiration and over-limit check...');

		try {
			const now = new Date();
			let totalDeactivated = 0;

			// Get all active plans
			const activePlans = await this.creditRepository.find({
				where: { isActive: true },
			});

			this.logger.info(`Checking ${activePlans.length} active plans`);

			for (const plan of activePlans) {
				let shouldDeactivate = false;
				let reason = '';

				// Check 1: Has the plan expired (end date passed)?
				if (plan.endDate < now) {
					shouldDeactivate = true;
					reason = `Plan expired on ${plan.endDate.toISOString()}`;
				}

				// Check 2: Has the plan exceeded credit limit?
				if (!shouldDeactivate && plan.usedCredit >= plan.credit) {
					shouldDeactivate = true;
					reason = `Credit limit exceeded: ${plan.usedCredit}/${plan.credit}`;
				}

				// Deactivate the plan if needed
				if (shouldDeactivate) {
					plan.isActive = false;
					await this.creditRepository.save(plan);

					this.logger.warn(
						`Deactivated plan ${plan.id} for project ${plan.projectId}. Reason: ${reason}`,
					);

					totalDeactivated++;

					// Auto-activate next available plan for this project
					await this.activateNextAvailablePlan(plan.projectId);

					// You can emit an event here to notify the user
					// Example: this.eventService.emit('plan-deactivated', { plan, reason });
				}
			}

			if (totalDeactivated > 0) {
				this.logger.info(`Plan expiration check completed. Deactivated ${totalDeactivated} plans.`);
			} else {
				this.logger.info('Plan expiration check completed. No plans deactivated.');
			}
		} catch (error) {
			this.logger.error('Error in plan expiration check:', error);
		}
	}

	/**
	 * Check if a specific plan should be deactivated
	 */
	async checkPlan(planId: number): Promise<{ shouldDeactivate: boolean; reason?: string }> {
		const plan = await this.creditRepository.findOneBy({ id: planId });

		if (!plan) {
			return { shouldDeactivate: false };
		}

		if (!plan.isActive) {
			return { shouldDeactivate: false };
		}

		const now = new Date();

		// Check expiration
		if (plan.endDate < now) {
			return {
				shouldDeactivate: true,
				reason: `Plan expired on ${plan.endDate.toISOString()}`,
			};
		}

		// Check credit limit
		if (plan.usedCredit >= plan.credit) {
			return {
				shouldDeactivate: true,
				reason: `Credit limit exceeded: ${plan.usedCredit}/${plan.credit}`,
			};
		}

		return { shouldDeactivate: false };
	}

	/**
	 * Manually trigger plan expiration check (for testing or manual runs)
	 */
	async manualCheck() {
		this.logger.info('Manual plan expiration check triggered');
		await this.checkAndDeactivatePlans();
	}

	/**
	 * Automatically activate the next available plan for a project
	 */
	private async activateNextAvailablePlan(projectId: string) {
		try {
			// Find the next available inactive plan for this project
			const nextPlan = await this.creditRepository.findOne({
				where: {
					projectId,
					isActive: false,
					endDate: new Date(), // Only activate plans that are still valid
				},
				order: {
					createdAt: 'ASC', // Activate the oldest available plan first
				},
			});

			if (nextPlan) {
				nextPlan.isActive = true;
				await this.creditRepository.save(nextPlan);

				this.logger.info(
					`Automatically activated next plan ${nextPlan.id} for project ${projectId}`,
				);
			} else {
				this.logger.warn(
					`No available backup plan found for project ${projectId}. Project now has no active plan.`,
				);
			}
		} catch (error) {
			this.logger.error(`Error activating next available plan for project ${projectId}:`, error);
		}
	}

	/**
	 * Get statistics about plan expirations
	 */
	async getExpirationStats() {
		const now = new Date();

		// Count active plans
		const activePlans = await this.creditRepository.count({
			where: { isActive: true },
		});

		// Count expired but still active (shouldn't happen if cron is working)
		const expiredButActive = await this.creditRepository.count({
			where: {
				isActive: true,
				endDate: LessThanOrEqual(now),
			},
		});

		// Count over-limit but still active
		const overLimitPlans = await this.creditRepository
			.createQueryBuilder('plan')
			.where('plan.isActive = :isActive', { isActive: true })
			.andWhere('plan.usedCredit >= plan.credit')
			.getCount();

		return {
			totalActivePlans: activePlans,
			expiredButActive,
			overLimitButActive: overLimitPlans,
			needsAttention: expiredButActive + overLimitPlans,
		};
	}
}
