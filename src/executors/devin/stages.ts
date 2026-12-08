import { DEVIN_EXECUTOR } from './executorId.ts';
import type { FactorySpec, StageSpec } from '../../spec.ts';
import { stagesByExecutor } from '../../spec.ts';

export { DEVIN_EXECUTOR } from './executorId.ts';

export const devinStages = (spec: FactorySpec): StageSpec[] => stagesByExecutor(spec, DEVIN_EXECUTOR);