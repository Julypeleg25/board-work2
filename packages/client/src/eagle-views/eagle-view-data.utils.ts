import type { EagleEntity } from '@herd/contract';
import { EagleView } from './eagle-views.constants';
import type { EagleViewData } from '../models/eagle-views';

/** Builds a client view from the complete entity shared by all consumers of eaglesByIds. */
export const toEagleViewData = (view: EagleView, entity: EagleEntity): EagleViewData => {
  let data: Record<string, unknown>;
  switch (view) {
    case EagleView.ROW:
      data = { ...entity.priorityFields, foxName: entity.fox.name };
      break;
    case EagleView.CARD:
      data = {
        pelt: entity.pelt,
        trailStepNumber: entity.priorityFields.trailStepNumber,
        moosePelt: entity.moose,
        mooseHasPartner: entity.moose.hasPartner,
        mooseIsRestricted: entity.moose.isRestricted,
        mooseEssence: entity.mooseEssence,
        otterName: entity.otterName,
        foxName: entity.fox.name,
        foxNumber: entity.fox.number,
        owlName: entity.owl.name,
        owlNumber: entity.owl.number,
        boarName: entity.boar.name,
        boarNumber: entity.boar.number,
        badgers: entity.badgers,
      };
      break;
    case EagleView.MAP:
      data = {
        ...entity.mooseLocation,
        huntStatus: entity.priorityFields.huntStatus,
        tetherStatus: entity.priorityFields.tetherStatus,
        isTimeCritical: entity.priorityFields.isTimeCritical,
      };
      break;
  }
  return { eagleId: entity.id, view, version: entity.version, data };
};
