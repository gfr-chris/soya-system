'use client';

import { useState, type FormEvent } from 'react';
import SubmitButton from '@/components/SubmitButton';
import { archiveCustomers } from './actions';
import { MAX_CUSTOMERS_PER_BATCH } from './customer-input';
import CustomerStatusForm from './CustomerStatusForm';

type Customer = { id: string; display_name: string; status: 'active' | 'archived'; createdAtLabel: string };

export default function CustomerDirectoryTable({ customers, admin, status }: {
  customers: Customer[];
  admin: boolean;
  status: 'active' | 'archived';
}) {
  const canArchive = admin && status === 'active';
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectedCount = customers.reduce((count, customer) => count + Number(selectedIds.has(customer.id)), 0);
  const [selectionMessage, setSelectionMessage] = useState('');

  const toggleCustomer = (id: string, checked: boolean) => {
    if (checked && !selectedIds.has(id) && selectedCount >= MAX_CUSTOMERS_PER_BATCH) {
      setSelectionMessage(`Select no more than ${MAX_CUSTOMERS_PER_BATCH} customers at a time.`);
      return;
    }
    setSelectionMessage('');
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleAll = (checked: boolean) => {
    if (checked && customers.length > MAX_CUSTOMERS_PER_BATCH) {
      setSelectionMessage(`Use the search filter to select no more than ${MAX_CUSTOMERS_PER_BATCH} customers at a time.`);
      return;
    }
    setSelectionMessage('');
    setSelectedIds((current) => {
      const next = new Set(current);
      customers.forEach((customer) => checked ? next.add(customer.id) : next.delete(customer.id));
      return next;
    });
  };

  const confirmArchive = (event: FormEvent<HTMLFormElement>) => {
    if (!selectedCount || !window.confirm(`Archive ${selectedCount} selected customer${selectedCount === 1 ? '' : 's'}? Their ledger history will be preserved.`)) {
      event.preventDefault();
    }
  };

  return (
    <>
      {canArchive && <form id="archive-selected-customers" action={archiveCustomers} className="card customer-bulk-toolbar" onSubmit={confirmArchive}>
        <p role="status">{selectionMessage || `${selectedCount} selected`}</p>
        <div className="customer-bulk-buttons">
          <button type="button" className="btn sec" disabled={!selectedCount} onClick={() => {
            setSelectedIds(new Set());
            setSelectionMessage('');
          }}>Clear selection</button>
          <SubmitButton className="btn btn-danger" disabled={!selectedCount} pendingText="Archiving…">Archive selected</SubmitButton>
        </div>
      </form>}
      <div className="table-scroll">
        <table className="t">
          <thead><tr>
            {canArchive && <th className="customer-selection-cell">
              <input
                type="checkbox"
                aria-label="Select all visible active customers"
                checked={customers.length > 0 && selectedCount === customers.length}
                onChange={(event) => toggleAll(event.target.checked)}
              />
            </th>}
            <th>Customer</th><th>Status</th><th>Added</th><th>Action</th>
          </tr></thead>
          <tbody>{customers.map((customer) => (
            <tr key={customer.id}>
              {canArchive && <td className="customer-selection-cell">
                <input
                  type="checkbox"
                  name="customerIds"
                  value={customer.id}
                  form="archive-selected-customers"
                  aria-label={`Select ${customer.display_name}`}
                  checked={selectedIds.has(customer.id)}
                  onChange={(event) => toggleCustomer(customer.id, event.target.checked)}
                />
              </td>}
              <td>{customer.display_name}</td><td>{customer.status}</td>
              <td>{customer.createdAtLabel}</td>
              <td>{admin && <CustomerStatusForm id={customer.id} name={customer.display_name} status={customer.status} />}</td>
            </tr>
          ))}
          {customers.length === 0 && <tr><td colSpan={canArchive ? 5 : 4} className="empty-state">No {status} customers found.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
