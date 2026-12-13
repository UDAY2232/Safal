import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, Package, Users, Truck, FileText, ShoppingCart, CreditCard, Loader2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';

interface SearchResult {
  id: string;
  type: 'PO' | 'CD' | 'Employee' | 'Supplier' | 'Buyer' | 'Invoice';
  title: string;
  subtitle: string;
  page: string;
  params?: { orderId?: string; orderNumber?: string };
}

const TYPE_META: Record<SearchResult['type'], { icon: any; color: string }> = {
  PO: { icon: ShoppingCart, color: 'bg-emerald-100 text-[#064D2B]' },
  CD: { icon: CreditCard, color: 'bg-amber-100 text-amber-800' },
  Employee: { icon: Users, color: 'bg-sky-100 text-sky-800' },
  Supplier: { icon: Truck, color: 'bg-orange-100 text-orange-800' },
  Buyer: { icon: Users, color: 'bg-teal-100 text-teal-800' },
  Invoice: { icon: FileText, color: 'bg-indigo-100 text-indigo-800' },
};

export const GlobalSearch: React.FC = () => {
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);

  const role = user?.role;
  const canSee = useMemo(
    () => ({
      po: role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'VENDOR',
      cd: role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'EMPLOYEE',
      employees: role === 'ADMIN',
      suppliers: role === 'ADMIN' || role === 'ACCOUNTANT',
      buyers: role === 'ADMIN' || role === 'ACCOUNTANT' || role === 'SALES_EMPLOYEE',
      invoices: role === 'ADMIN' || role === 'ACCOUNTANT',
    }),
    [role]
  );

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const found: SearchResult[] = [];
      const jobs: Promise<void>[] = [];

      const push = (r: SearchResult) => {
        if (!cancelled) found.push(r);
      };
      const matches = (s: any) => String(s || '').toLowerCase().includes(q);

      if (canSee.po || canSee.cd) {
        jobs.push(
          api
            .getPurchaseOrders()
            .then((list: any[]) => {
              (Array.isArray(list) ? list : []).forEach((po: any) => {
                const isCD = po.type === 'CD' || String(po.poNumber || '').startsWith('CD/');
                if (matches(po.poNumber) || matches(po.vendorName) || matches(po.buyerName)) {
                  if ((isCD && canSee.cd) || (!isCD && canSee.po)) {
                    push({
                      id: po.id,
                      type: isCD ? 'CD' : 'PO',
                      title: po.poNumber,
                      subtitle: isCD
                        ? `Customer Due - ${po.assignedEmployee?.name || po.buyerName || ''}`
                        : `Vendor - ${po.vendorName || ''}`,
                      page: isCD ? 'Customer Due (CD)' : 'Purchase Order (PO)',
                      params: { orderId: po.id, orderNumber: po.poNumber },
                    });
                  }
                }
              });
            })
            .catch(() => {})
        );
      }

      if (canSee.employees) {
        jobs.push(
          api
            .getEmployees()
            .then((res: any) => {
              const list = Array.isArray(res) ? res : res?.employees || [];
              list.forEach((emp: any) => {
                if (matches(emp.name) || matches(emp.email) || matches(emp.phone)) {
                  push({
                    id: emp.id,
                    type: 'Employee',
                    title: emp.name,
                    subtitle: `${emp.designation || emp.department || 'Staff'} - ${emp.email || ''}`,
                    page: 'Employees',
                  });
                }
              });
            })
            .catch(() => {})
        );
      }

      if (canSee.suppliers) {
        jobs.push(
          api
            .getSuppliers()
            .then((list: any[]) => {
              (Array.isArray(list) ? list : []).forEach((sup: any) => {
                if (matches(sup.name) || matches(sup.businessName) || matches(sup.phone) || matches(sup.contactPerson)) {
                  push({
                    id: sup.id,
                    type: 'Supplier',
                    title: sup.businessName || sup.name,
                    subtitle: sup.contactPerson || sup.phone || 'Supplier',
                    page: 'Suppliers',
                  });
                }
              });
            })
            .catch(() => {})
        );
      }

      if (canSee.buyers) {
        jobs.push(
          api
            .getBuyersDirectory()
            .then((res: any) => {
              const list = Array.isArray(res) ? res : res?.buyers || [];
              list.forEach((b: any) => {
                if (matches(b.name) || matches(b.businessName) || matches(b.email) || matches(b.phone)) {
                  push({
                    id: b.id,
                    type: 'Buyer',
                    title: b.businessName || b.name,
                    subtitle: b.assignedEmployee?.name ? `Handled by ${b.assignedEmployee.name}` : 'Buyer',
                    page: role === 'SALES_EMPLOYEE' ? 'Sales: My Buyers & Leads' : 'Buyer Mgmt: All Buyers',
                  });
                }
              });
            })
            .catch(() => {})
        );
      }

      if (canSee.invoices) {
        jobs.push(
          api
            .getInvoices()
            .then((res: any) => {
              const list = res?.invoices || [];
              list.forEach((inv: any) => {
                if (matches(inv.invoiceNumber) || matches(inv.buyerName) || matches(inv.buyer?.name)) {
                  push({
                    id: inv.id,
                    type: 'Invoice',
                    title: inv.invoiceNumber,
                    subtitle: `${inv.buyerName || inv.buyer?.name || 'Invoice'}`,
                    page: 'Invoices',
                  });
                }
              });
            })
            .catch(() => {})
        );
      }

      await Promise.all(jobs);
      if (!cancelled) {
        setResults(found.slice(0, 12));
        setLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, canSee]);

  const hasQuery = query.trim().length >= 2;

  return (
    <div ref={boxRef} className="relative flex-1 max-w-xl min-w-0">
      <div className="flex items-center gap-2 bg-emerald-50/80 border border-emerald-200 rounded-xl px-3 h-9 focus-within:ring-2 focus-within:ring-emerald-400/60 transition">
        <Search size={15} className="text-[#064D2B] flex-shrink-0" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search orders, people, invoices..."
          className="bg-transparent w-full text-sm text-gray-800 placeholder-gray-400 outline-none min-w-0"
          aria-label="Global search"
        />
        {loading && <Loader2 size={14} className="animate-spin text-[#087a3e] flex-shrink-0" />}
        {query && !loading && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-gray-400 hover:text-gray-600 cursor-pointer"
            aria-label="Clear search"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {open && hasQuery && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-2xl shadow-2xl border border-gray-100 z-[100] overflow-hidden">
          {results.length === 0 && !loading && (
            <div className="px-4 py-6 text-center text-sm text-gray-500">
              No matching records found for "{query}"
            </div>
          )}
          {results.map((r) => {
            const meta = TYPE_META[r.type];
            const Icon = meta.icon;
            return (
              <button
                key={`${r.type}-${r.id}`}
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery('');
                  window.dispatchEvent(
                    new CustomEvent('safal_global_search_navigate', { detail: { page: r.page, params: r.params } })
                  );
                }}
                className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-emerald-50/70 transition text-left cursor-pointer"
              >
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${meta.color}`}>
                  <Icon size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-gray-800 truncate">{r.title}</span>
                  <span className="block text-xs text-gray-500 truncate">{r.subtitle}</span>
                </span>
                <span className="text-[10px] font-black uppercase tracking-wide text-gray-400 flex-shrink-0">
                  {r.type}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
