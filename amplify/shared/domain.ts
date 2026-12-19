/**
 * Pure domain types and helpers shared by Lambdas AND the React app.
 * Keep this file free of AWS SDK imports so the frontend can bundle it.
 */

export const ROLES = ['COORDINATOR', 'VOLUNTEER', 'SHELTER_STAFF'] as const;
export type Role = (typeof ROLES)[number];

export const CLAIM_STATUS = ['CLAIMED', 'PICKED_UP', 'DELIVERED', 'CANCELLED', 'EXPIRED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUS)[number];
export const ACTIVE_CLAIM_STATUSES: ClaimStatus[] = ['CLAIMED', 'PICKED_UP'];

export type NeedStatus = 'OPEN' | 'CLOSED';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface CollectionPoint extends GeoPoint {
  id: string;
  name: string;
  address?: string | null;
  openHours?: string | null;
}

export interface Shelter extends GeoPoint {
  id: string;
  name: string;
  address?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  capacity?: number | null;
}

/**
 * qtyAvailable is a denormalised counter (= qtyOnHand - qtyReserved).
 * DynamoDB condition expressions cannot do arithmetic, so we keep the value we
 * need to guard on as its own attribute and move all three atomically.
 */
export interface InventoryItem {
  id: string;
  pointId: string;
  itemType: string;
  size: string;
  qtyOnHand: number;
  qtyReserved: number;
  qtyAvailable: number;
  editVersion: number;
}

/**
 * qtyOpen = qtyRequested - qtyPledged - qtyFulfilled. It can go NEGATIVE when a
 * shelter lowers its request after volunteers already pledged items: that is
 * exactly the "needs changed mid-route" signal the reroute advisor reacts to.
 */
export interface ShelterNeed {
  id: string;
  shelterId: string;
  itemType: string;
  size: string;
  qtyRequested: number;
  qtyPledged: number;
  qtyFulfilled: number;
  qtyOpen: number;
  priority?: number | null;
  status?: NeedStatus | null;
  note?: string | null;
  editVersion: number;
}

export interface ClaimLine {
  inventoryItemId: string;
  needId: string;
  shelterId: string;
  itemType: string;
  size: string;
  qty: number;
}

export type RerouteKind = 'MOVE' | 'RETURN';

export interface RerouteSuggestion {
  id: string;
  kind: RerouteKind;
  fromNeedId: string;
  fromShelterId: string;
  toNeedId?: string | null;
  toShelterId?: string | null;
  inventoryItemId: string;
  qty: number;
  distanceKm?: number | null;
  reason: string;
  createdAt: string;
}

export interface Claim {
  id: string;
  volunteerId: string;
  volunteerName?: string | null;
  pointId: string;
  status: ClaimStatus;
  lines: ClaimLine[];
  leaseExpiresAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  rerouteSuggestion?: RerouteSuggestion | null;
  version: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface DomainEvent {
  id: string;
  aggregateId: string;
  aggregateType: 'Claim' | 'InventoryItem' | 'ShelterNeed' | 'System';
  type: string;
  actorId?: string | null;
  actorName?: string | null;
  payload?: Record<string, unknown> | null;
  at: string;
}

export interface OpResult<T = unknown> {
  ok: boolean;
  code: string;
  message?: string | null;
  data?: T | null;
}

export const itemLabel = (itemType: string, size: string) => `${itemType} (${size})`;

export const sumQty = (lines: { qty: number }[]) => lines.reduce((s, l) => s + l.qty, 0);
