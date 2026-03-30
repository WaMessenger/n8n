import { Service } from '@n8n/di';
import { DataSource, IsNull, LessThanOrEqual, Repository } from '@n8n/typeorm';

import { ProjectRoleHistory } from '../entities';

@Service()
export class ProjectRoleHistoryRepository extends Repository<ProjectRoleHistory> {
	constructor(dataSource: DataSource) {
		super(ProjectRoleHistory, dataSource.manager);
	}

	/**
	 * Store original role before downgrade
	 */
	async storeOriginalRole(
		projectId: string,
		userId: string,
		originalRoleSlug: string,
	): Promise<void> {
		const history = this.create({
			id: crypto.randomUUID(),
			projectId,
			userId,
			originalRoleSlug,
			downgradedAt: new Date(),
			restoredAt: null,
		});

		await this.save(history);
	}

	/**
	 * Get original role for restoration
	 */
	async getOriginalRole(projectId: string, userId: string): Promise<ProjectRoleHistory | null> {
		return await this.findOne({
			where: {
				projectId,
				userId,
				restoredAt: IsNull(),
			},
			order: {
				downgradedAt: 'DESC',
			},
		});
	}

	/**
	 * Mark role as restored
	 */
	async markAsRestored(projectId: string, userId: string): Promise<void> {
		await this.update(
			{
				projectId,
				userId,
				restoredAt: IsNull(),
			},
			{
				restoredAt: new Date(),
			},
		);
	}

	/**
	 * Get all pending restorations for a project
	 */
	async getPendingRestorations(projectId: string): Promise<ProjectRoleHistory[]> {
		return await this.find({
			where: {
				projectId,
				restoredAt: IsNull(),
			},
		});
	}

	/**
	 * Clean up old restored records (optional cleanup method)
	 */
	async cleanupOldRestoredRecords(daysOld: number = 30): Promise<void> {
		const cutoffDate = new Date();
		cutoffDate.setDate(cutoffDate.getDate() - daysOld);

		await this.delete({
			restoredAt: LessThanOrEqual(cutoffDate),
		});
	}
}
