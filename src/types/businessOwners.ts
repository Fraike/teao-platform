import type { OwnerRole } from '../../server/shared/business-owners.ts';
export { ownerRoles, type OwnerRole } from '../../server/shared/business-owners.ts';
interface Person { value: string; label: string }
export interface OwnerPreview {
  role: OwnerRole;
  from: string;
  sources: Person[];
  candidates: Person[];
  records: string[];
  defaults: string[];
  revision: string;
}
