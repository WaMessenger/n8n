import { Entity, Index, PrimaryColumn } from '@n8n/typeorm';

import { DateTimeColumn, WithTimestamps } from './abstract-entity';

@Entity('project_role_history')
@Index(['projectId', 'userId'])
@Index(['restoredAt'])
export class ProjectRoleHistory extends WithTimestamps {
	@PrimaryColumn({ type: 'varchar', length: 36 })
	id: string;

	@PrimaryColumn({ type: 'varchar', length: 36, name: 'project_id' })
	projectId: string;

	@PrimaryColumn({ type: 'varchar', length: 36, name: 'user_id' })
	userId: string;

	@PrimaryColumn({ type: 'varchar', length: 255, name: 'original_role_slug' })
	originalRoleSlug: string;

	@DateTimeColumn({ name: 'downgraded_at' })
	downgradedAt: Date;

	@DateTimeColumn({ name: 'restored_at', nullable: true })
	restoredAt: Date | null;
}