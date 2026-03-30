import { Column, Entity, Index, PrimaryGeneratedColumn } from '@n8n/typeorm';

import { DateTimeColumn, WithTimestamps } from './abstract-entity';

@Entity()
export class Credit extends WithTimestamps {
	@PrimaryGeneratedColumn()
	id: number;

	@Column('float', { default: 0 })
	credit: number;

	@Column('float', { default: 0 })
	usedCredit: number;

	@DateTimeColumn()
	startDate: Date;

	@DateTimeColumn()
	endDate: Date;

	@Column('varchar', { length: 255 })
	@Index()
	projectId: string;

	@Column('int', { nullable: true })
	planId: number | null;

	@Column('boolean', { default: true })
	isActive: boolean;
}
