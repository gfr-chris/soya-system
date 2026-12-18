export const EXPENSE_CATEGORIES = [
  { value: 'raw_materials', label: 'Raw materials' },
  { value: 'packaging', label: 'Packaging' },
  { value: 'transport', label: 'Transport' },
  { value: 'utilities', label: 'Utilities' },
  { value: 'wages', label: 'Wages' },
  { value: 'rent', label: 'Rent' },
  { value: 'other', label: 'Other' },
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]['value'];

export const expenseCategoryLabel = (category: string) =>
  EXPENSE_CATEGORIES.find((item) => item.value === category)?.label ?? 'Other';
