/** The services that can be ordered. The rest of the list is still to come. */
import { clickhouse } from './clickhouse';
import { documentdb } from './documentdb';
import { dragonfly } from './dragonfly';
import { kafka } from './kafka';
import { opensearch } from './opensearch';
import { postgresql } from './postgresql';
import { rabbitmq } from './rabbitmq';
import { redis } from './redis';
import { Service } from './types';

export const SERVICES: Service[] = [
  postgresql,
  documentdb,
  clickhouse,
  redis,
  dragonfly,
  rabbitmq,
  kafka,
  opensearch,
];
