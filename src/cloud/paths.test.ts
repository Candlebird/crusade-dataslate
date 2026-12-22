import { expect, it } from 'vitest';
import * as paths from './paths';
import { BLUEPRINT_PREFIX } from '../rules/training/blueprint';
import { CLOUD_RUN_PREFIX } from '../rules/training/cloudRun';
import { WARPATH_RUN_PREFIX } from '../rules/warpath/cloud';
import { ZONE_SAVE_PREFIX } from '../rules/zone/save';

it('names the same cloud paths as the games do', () => {
  expect({ ...paths }).toEqual({ ZONE_SAVE_PREFIX, BLUEPRINT_PREFIX, CLOUD_RUN_PREFIX, WARPATH_RUN_PREFIX });
});
