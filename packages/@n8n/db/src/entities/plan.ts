import { Column, Entity, PrimaryGeneratedColumn } from '@n8n/typeorm';

import { WithTimestamps } from './abstract-entity';

@Entity()
export class Plan extends WithTimestamps {
	@PrimaryGeneratedColumn()
	id: number;

	@Column('varchar', { length: 255 })
	name: string;

	@Column('int')
	credit: number;

	@Column('int')
	cycle: number;

	@Column('varchar', { length: 1000, nullable: true })
	description: string | null;
}
