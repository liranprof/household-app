// Row shapes as returned by the database (snake_case, matching the migrations).
import type {
  ItemKind,
  ItemLocation,
  ItemStatus,
  OccurrenceStatus,
  PaymentMethod,
  PaymentStatus,
  PrivateMode,
  Recurrence,
  Role,
  Visibility,
  DefaultAssignee,
  ReminderDefaults,
} from '@shared/index.ts';

export interface Member {
  user_id: string;
  household_id: string;
  display_name: string;
  email: string;
  role: Role;
  active: boolean;
  joined_seq: number;
}

export interface UserPrefs {
  user_id: string;
  default_assignee: DefaultAssignee;
  reminder_defaults: ReminderDefaults;
  quiet_hours: { start: string; end: string };
  cart_gap_hours: number;
  view_toggles: Record<string, unknown>;
}

export interface BinHolder {
  user_id: string;
  at: string;
  was_assignee: boolean;
  was_designator: boolean;
  warned?: boolean;
}

export interface Item {
  id: string;
  household_id: string;
  kind: ItemKind;
  title: string;
  notes: string | null;
  created_by: string;
  opened_at: string;
  due_at: string | null;
  due_has_time: boolean;
  status: ItemStatus;
  closed_at: string | null;
  closed_by: string | null;
  visibility: Visibility;
  shared_with: string[];
  assignees: string[];
  designator_id: string | null;
  bin_holders: BinHolder[];
  location: ItemLocation | null;
  recurrence: Recurrence | null;
  reminder_offset_minutes: number | null;
  client_id: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface ShoppingDetails {
  item_id: string;
  quantity: number | null;
  unit: string | null;
  category_id: string | null;
  product_id: string | null;
}

export interface ExpenseDetails {
  item_id: string;
  amount: number | null;
  is_estimate: boolean;
  payee: string | null;
  category_id: string | null;
  method: PaymentMethod | null;
  card_label: string | null;
  card_last4: string | null;
  installments: number;
  first_charge_on: string | null;
  private_mode: PrivateMode;
}

export interface Occurrence {
  id: string;
  item_id: string;
  due_at: string;
  status: OccurrenceStatus;
  done_by: string | null;
  done_at: string | null;
}

export interface Payment {
  id: string;
  item_id: string;
  seq: number;
  amount: number;
  due_on: string;
  status: PaymentStatus;
  marked_by: string | null;
  marked_at: string | null;
}

/** Item joined with whatever per-kind rows it has. */
export interface ItemFull extends Item {
  shopping_details: ShoppingDetails | null;
  expense_details: ExpenseDetails | null;
  task_occurrences: Occurrence[];
  expense_payments: Payment[];
}

export interface Category {
  id: string;
  household_id: string;
  kind: 'shopping' | 'expense';
  system_name: string;
  is_default: boolean;
  created_by: string | null;
  created_seq: number;
}

export interface CategoryPref {
  user_id: string;
  category_id: string;
  personal_name: string | null;
  sort_order: number | null;
}

export interface Product {
  id: string;
  name: string;
  name_key: string;
  category_id: string | null;
  last_quantity: number | null;
  last_unit: string | null;
  last_bought_at: string | null;
}

export interface Attachment {
  id: string;
  item_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  size: number;
  uploaded_by: string;
  created_at: string;
}

export interface HistoryEntry {
  id: number;
  item_id: string;
  actor_id: string | null;
  changed_fields: string[];
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  at: string;
}

export interface BinRequest {
  id: string;
  item_id: string;
  user_id: string;
  requested_by: string | null;
  pick_designator: boolean;
  created_at: string;
  expires_at: string;
  answer: 'keep' | 'bin' | 'expired' | null;
}

export interface CategoryRenameRequest {
  id: string;
  category_id: string;
  new_name: string;
  requested_by: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}
