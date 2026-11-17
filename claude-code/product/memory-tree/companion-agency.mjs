// Memory-tree adapter. The independent domain owns affect, motivation and queues.
import {createCompanionState} from '../companion-state/index.mjs';
export function createAgency(tree,db,options={}){return createCompanionState({...options,sources:tree,db});}
