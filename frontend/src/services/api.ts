import { compressImageFile } from '../utils/imageUtils';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '') + '/api';

function getAuthHeader(): Record<string, string> {
  const token = localStorage.getItem('safal_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  // Universal Image Auto-Compression Guard:
  // If sending FormData with any image larger than 300KB, automatically compress it
  // on the client before network transmission to permanently prevent HTTP 413 (Request Entity Too Large).
  if (options.body instanceof FormData && typeof (options.body as any).entries === 'function') {
    try {
      const optimizedFormData = new FormData();
      for (const [key, value] of (options.body as any).entries()) {
        if (value instanceof File && value.type.startsWith('image/') && value.size > 300 * 1024) {
          try {
            const compressed = await compressImageFile(value);
            optimizedFormData.append(key, compressed);
          } catch {
            optimizedFormData.append(key, value);
          }
        } else {
          optimizedFormData.append(key, value);
        }
      }
      options.body = optimizedFormData;
    } catch {
      // Fallback to original body if FormData iteration fails
    }
  }

  const headers = {
    ...getAuthHeader(),
    ...(options.headers || {}),
  } as Record<string, string>;

  // Don't set Content-Type if sending FormData (let browser set multipart boundary)
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    let errorMsg = 'An error occurred';
    let data: any = null;
    try {
      data = await response.json();
      errorMsg = data.error || data.message || errorMsg;
    } catch {
      errorMsg = response.statusText || errorMsg;
    }
    if (response.status === 413) {
      errorMsg = 'File or image payload is too large. Image auto-compression has been enabled.';
    }
    const error: any = new Error(errorMsg);
    error.status = response.status;
    error.data = data;
    if (response.status === 401 && !endpoint.startsWith('/auth/login')) {
      localStorage.removeItem('safal_token');
      localStorage.removeItem('safal_user');
      window.dispatchEvent(new CustomEvent('safal_auth_expired', { detail: { message: errorMsg } }));
    }
    if (
      response.status === 403 &&
      (data?.underMaintenance ||
        data?.error === 'SERVER_UNDER_MAINTENANCE' ||
        errorMsg.toLowerCase().includes('maintenance') ||
        errorMsg.toLowerCase().includes('suspended'))
    ) {
      window.dispatchEvent(
        new CustomEvent('safal_server_maintenance', {
          detail: { message: errorMsg, isSuspended: true, data },
        })
      );
    }
    throw error;
  }

  // Handle CSV/text responses
  const contentType = response.headers.get('content-type');
  if (contentType && contentType.includes('text/csv')) {
    return (await response.text()) as unknown as T;
  }

  if (response.status === 204) {
    return {} as T;
  }

  return response.json();
}

export const api = {
  // Auth
  login: (data: any) => request<any>('/auth/login', { method: 'POST', body: JSON.stringify(data) }),
  getMe: () => request<any>('/auth/me'),
  logout: () => request<any>('/auth/logout', { method: 'POST' }),
  resetPassword: (data: any) => request<any>('/auth/reset-password', { method: 'POST', body: JSON.stringify(data) }),
  getAuthSessions: (params?: { scope?: 'admin' | 'all' | 'self'; userId?: string }) => {
    const q = new URLSearchParams();
    if (params?.scope) q.set('scope', params.scope);
    if (params?.userId) q.set('userId', params.userId);
    const qs = q.toString();
    return request<any>(`/auth/sessions${qs ? `?${qs}` : ''}`);
  },
  revokeAuthSession: (sessionId: string) =>
    request<any>(`/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  revokeOtherAuthSessions: (data?: { userId?: string; includeCurrent?: boolean }) =>
    request<any>('/auth/sessions/revoke-others', { method: 'POST', body: JSON.stringify(data || {}) }),

  // Admin
  getAdminDashboard: () => request<any>('/admin/dashboard'),
  getAdminUsers: () => request<any[]>('/admin/users'),
  getAccountants: () => request<any[]>('/admin/accountants'),
  createAccountant: (data: any) => request<any>('/admin/accountants', { method: 'POST', body: JSON.stringify(data) }),
  updateAccountant: (id: string, data: any) => request<any>(`/admin/accountants/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  toggleAccountantStatus: (id: string, status?: string) =>
    request<any>(`/admin/accountants/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  getAccountantPerformance: () => request<any>('/admin/accountant-performance'),
  getActivityLogs: (params: string = '') => request<any>(`/admin/activity-logs${params}`),

  // Suppliers
  getSuppliers: (params: string = '') => request<any[]>(`/suppliers${params}`),
  getSupplierById: (id: string) => request<any>(`/suppliers/${id}`),
  createSupplier: (data: any) => request<any>('/suppliers', { method: 'POST', body: JSON.stringify(data) }),
  updateSupplier: (id: string, data: any) => request<any>(`/suppliers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  // Purchase Orders
  getPurchaseOrders: (params: string = '') => request<any[]>(`/purchase-orders${params}`),
  getPurchaseOrderById: (id: string) => request<any>(`/purchase-orders/${encodeURIComponent(id)}`),
  createPurchaseOrder: (data: any) => {
    const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
    return request<any>('/purchase-orders', {
      method: 'POST',
      body: isForm ? data : JSON.stringify(data),
    });
  },
  submitPurchaseOrder: (id: string) => request<any>(`/purchase-orders/${encodeURIComponent(id)}/submit`, { method: 'POST' }),
  approvePurchaseOrder: (id: string) => request<any>(`/purchase-orders/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
  rejectPurchaseOrder: (id: string, reason: string) =>
    request<any>(`/purchase-orders/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  closePurchaseOrder: (id: string, data?: { closureAction?: 'CLOSE_WRITE_OFF' | 'CLOSE_FULLY_SETTLED'; adjustmentCategory?: string; remarks?: string; reason?: string }) =>
    request<any>(`/purchase-orders/${encodeURIComponent(id)}/close`, { method: 'POST', body: data ? JSON.stringify(data) : undefined }),
  editClosedPurchaseOrder: (id: string, data: { closureLossAmount?: number; closureAdjustmentCategory?: string; remarks?: string; correctionReason: string }) =>
    request<any>(`/purchase-orders/${encodeURIComponent(id)}/closed-edit`, { method: 'PUT', body: JSON.stringify(data) }),
  verifyDuePaymentProof: (id: string, notes?: string) =>
    request<any>(`/purchase-orders/${encodeURIComponent(id)}/verify-proof`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    }),
  deletePurchaseOrderProof: (id: string, data: { proofUrl?: string; proofId?: string }) =>
    request<any>(`/purchase-orders/${encodeURIComponent(id)}/proofs`, {
      method: 'DELETE',
      body: JSON.stringify(data),
    }),
  updatePurchaseOrder: (id: string, data: any) => request<any>(`/purchase-orders/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePurchaseOrder: (id: string) => request<any>(`/purchase-orders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createDuePurchaseOrder: (data: any) => {
    const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
    return request<any>('/purchase-orders/due-orders', {
      method: 'POST',
      body: isForm ? data : JSON.stringify(data),
    });
  },
  transferCDResponsibility: (data: { poIds: string[]; employeeId: string; reason?: string }) =>
    request<any>('/purchase-orders/transfer-cd', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getCDTransferHistory: () => request<any>('/purchase-orders/cd-transfer-history'),
  updatePOFinancials: (id: string, data: any) =>
    request<any>(`/purchase-orders/${id}/financials`, { method: 'POST', body: JSON.stringify(data) }),
  recordDuePayment: (id: string, data: FormData | {
    amount?: number;
    paymentMode?: string;
    reference?: string;
    notes?: string;
    markClosed?: boolean;
    newAdvanceAmount?: number;
    newPendingAmount?: number;
    proofNotes?: string;
  }) => {
    const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
    return request<any>(`/purchase-orders/${id}/due-payment`, {
      method: 'POST',
      body: isForm ? data : JSON.stringify(data),
    });
  },
  downloadPOPDFUrl: (id: string) => {
    const token = localStorage.getItem('safal_token') || '';
    return `${API_BASE}/purchase-orders/${id}/pdf?token=${encodeURIComponent(token)}`;
  },
  downloadPurchaseOrderPDF: async (id: string, poNumber?: string): Promise<void> => {
    const token = localStorage.getItem('safal_token');
    const res = await fetch(`${API_BASE}/purchase-orders/${id}/pdf`, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (!res.ok) {
      let errorMsg = 'Failed to download Purchase Order PDF';
      try {
        const data = await res.json();
        errorMsg = data.error || data.message || errorMsg;
      } catch {
        errorMsg = `${res.status} ${res.statusText}`;
      }
      throw new Error(errorMsg);
    }

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cleanNumber = (poNumber || id).replace(/[\/\\]/g, '_');
    a.download = `PurchaseOrder-${cleanNumber}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  },

  // Employees
  getEmployees: (params: string = '') => request<any>(`/employees${params}`),
  getEmployeeById: (id: string) => request<any>(`/employees/${id}`),
  createEmployee: (data: any) => request<any>('/employees', { method: 'POST', body: JSON.stringify(data) }),
  updateEmployee: (id: string, data: any) => request<any>(`/employees/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  toggleEmployeeStatus: (id: string) => request<any>(`/employees/${id}/status`, { method: 'PATCH' }),
  deleteEmployee: (id: string) => request<any>(`/employees/${id}`, { method: 'DELETE' }),

  // Wages
  getWages: (params: string = '') => request<any>(`/wages${params}`),
  getMySalary: () => request<{ hasProfile: boolean; mySalary: any }>('/wages/my-salary'),
  generateWagePeriod: (payPeriod: string) =>
    request<any>('/wages/generate-period', { method: 'POST', body: JSON.stringify({ payPeriod }) }),
  recordWagePayment: (id: string, data: any) =>
    request<any>(`/wages/${id}/payments`, { method: 'POST', body: JSON.stringify(data) }),

  // Expenses
  getExpenses: (params: string = '') => request<any>(`/expenses${params}`),
  getExpenseById: (id: string) => request<any>(`/expenses/${id}`),
  submitExpense: (formData: FormData) => request<any>('/expenses', { method: 'POST', body: formData }),
  reviewExpense: (id: string, notes?: string) =>
    request<any>(`/expenses/${id}/review`, { method: 'POST', body: JSON.stringify({ notes }) }),
  approveExpense: (id: string, data: { approvedAmount?: number; reason?: string }) =>
    request<any>(`/expenses/${id}/approve`, { method: 'POST', body: JSON.stringify(data) }),
  rejectExpense: (id: string, reason: string) =>
    request<any>(`/expenses/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  recordExpensePayment: (id: string, data: any) =>
    request<any>(`/expenses/${id}/payments`, { method: 'POST', body: JSON.stringify(data) }),
  requestExpenseReceipt: (id: string) =>
    request<any>(`/expenses/${id}/request-receipt`, { method: 'POST' }),
  notifyAllMissingReceipts: () =>
    request<any>('/expenses/notify-missing-receipts', { method: 'POST' }),
  uploadExpenseReceipt: (id: string, formData: FormData) =>
    request<any>(`/expenses/${id}/receipt`, { method: 'POST', body: formData }),

  // Clearance
  getClearanceBills: (params: string = '') => request<any>(`/clearance/bills${params}`),
  clearBillPayment: (data: any) => request<any>('/clearance/record-payment', { method: 'POST', body: JSON.stringify(data) }),

  // Reports
  getVendorCommissionReport: (params?: Record<string, string>) =>
    request<any>(`/reports/vendor-commissions${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  getAdminPOReport: (params?: Record<string, string>) =>
    request<any>(`/reports/admin-purchase-orders${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  getPOClosureAdjustments: (params?: Record<string, string>) =>
    request<any>(`/reports/po-closure-adjustments${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  downloadReportCSV: async (type: string): Promise<void> => {
    const token = localStorage.getItem('safal_token');
    const res = await fetch(`${API_BASE}/reports/${type}?format=csv`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SAFAL_${type}_report.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  // Notifications
  getNotifications: () => request<any>('/notifications'),
  markNotificationRead: (id: string) => request<any>(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => request<any>('/notifications/mark-all-read', { method: 'POST' }),
  sendNotice: (data: { target: 'ALL' | 'EMPLOYEES' | 'USER'; targetUserId?: string; title: string; message: string; type?: string }) =>
    request<any>('/notifications/send', { method: 'POST', body: JSON.stringify(data) }),

  // Settings & System
  getSettings: () => request<any>('/settings'),
  updateSettings: (data: any) => request<any>('/settings', { method: 'PUT', body: JSON.stringify(data) }),
  getSystemStatus: () => request<any>('/system/status'),

  // Invoices
  getInvoices: (params: string = '') => request<{ invoices: any[]; stats: any }>(`/invoices${params}`),
  getInvoiceById: (id: string) => request<any>(`/invoices/${id}`),
  createInvoice: (data: any) =>
    request<any>('/invoices', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  recordInvoicePayment: (id: string, data: any) =>
    request<any>(`/invoices/${id}/payment`, {
      method: 'PUT',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  deleteInvoice: (id: string) => request<{ message: string }>(`/invoices/${id}`, { method: 'DELETE' }),

  // Attendance
  clockInAttendance: (data?: any) => {
    if (data instanceof FormData) {
      return request<any>('/attendance/clock-in', { method: 'POST', body: data });
    }
    return request<any>('/attendance/clock-in', {
      method: 'POST',
      body: data ? JSON.stringify(data) : JSON.stringify({}),
    });
  },
  clockOutAttendance: (data?: any) => {
    if (data instanceof FormData) {
      return request<any>('/attendance/clock-out', { method: 'POST', body: data });
    }
    return request<any>('/attendance/clock-out', {
      method: 'POST',
      body: data ? JSON.stringify(data) : JSON.stringify({}),
    });
  },
  getTodayAttendance: () => request<any>('/attendance/today'),
  getMyAttendanceHistory: () => request<any>('/attendance/my-history'),
  getAllAttendance: (params: string = '') => request<any>(`/attendance/all${params}`),
  getEmployeeAttendanceSummary: (month?: string) =>
    request<any>(`/attendance/summary/employee${month ? `?month=${month}` : ''}`),
  submitAttendanceCorrection: (data: { attendanceRecordId: string; requestedTime?: string; reason: string }) =>
    request<any>('/attendance/correction-request', { method: 'POST', body: JSON.stringify(data) }),
  recordEmployeeLiveLocation: (data: {
    lat: number;
    lng: number;
    accuracy?: number | null;
    batteryLevel?: number | null;
    source?: string;
  }) =>
    request<any>('/attendance/live-location', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getAdminLiveEmployeeLocations: () => request<any>('/attendance/admin/live-locations'),
  setEmployeeOutOfHubPermission: (
    recordId: string,
    data: { approved: boolean; note?: string; waiveUnauthorizedPenalty?: boolean }
  ) =>
    request<any>(`/attendance/admin/${recordId}/hub-permission`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getAdminAttendanceManagement: (params: string = '') =>
    request<any>(`/attendance/admin/management${params}`),
  getAdminPenaltyReports: (month?: string) =>
    request<any>(`/attendance/admin/penalties${month ? `?month=${month}` : ''}`),
  reviewAttendanceCorrection: (id: string, data: { status: 'APPROVED' | 'REJECTED'; adminComments?: string; waivePenalty?: boolean }) =>
    request<any>(`/attendance/admin/correction/${id}/review`, { method: 'POST', body: JSON.stringify(data) }),
  reviewSalaryDeduction: (id: string, data: { status: 'APPROVED' | 'WAIVED' | 'PENDING_APPROVAL'; waiverReason?: string; adjustedAmount?: number }) =>
    request<any>(`/attendance/admin/deduction/${id}/review`, { method: 'POST', body: JSON.stringify(data) }),
  getWorkplaces: () => request<{ workplaces: any[] }>('/attendance/workplaces'),
  createWorkplace: (data: any) => request<any>('/attendance/admin/workplaces', { method: 'POST', body: JSON.stringify(data) }),
  updateWorkplace: (id: string, data: any) => request<any>(`/attendance/admin/workplaces/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWorkplace: (id: string) => request<any>(`/attendance/admin/workplaces/${id}`, { method: 'DELETE' }),
  getAttendancePolicy: () => request<{ policy: any }>('/attendance/admin/policy'),
  updateAttendancePolicy: (data: any) => request<any>('/attendance/admin/policy', { method: 'PUT', body: JSON.stringify(data) }),

  // Vendor Operations
  getVendorProfile: () => request<{ vendor: any }>('/vendor/profile'),
  updateVendorProfile: (data: any) => request<any>('/vendor/profile', { method: 'PUT', body: JSON.stringify(data) }),
  getVendorPOs: () => request<any[]>('/vendor/purchase-orders'),
  createVendorSupplyPO: (formData: FormData) =>
    request<any>('/vendor/supply-po', { method: 'POST', body: formData }),
  submitPODispatch: (formData: FormData) => request<any>('/vendor/dispatch', { method: 'POST', body: formData }),
  getVendorDashboardStats: () => request<any>('/vendor/dashboard-stats'),
  submitHubQCInspection: (poId: string, formData: FormData) =>
    request<any>(`/vendor/po/${poId}/qc-inspection`, { method: 'POST', body: formData }),

  // Admin Vendor Management
  getAllVendors: () => request<any[]>('/vendor/admin/all'),
  getVendorOperationsForAdmin: () => request<any[]>('/vendor/admin/operations'),
  createVendor: (data: any) => request<any>('/vendor/admin/create', { method: 'POST', body: JSON.stringify(data) }),
  toggleVendorKycLock: (id: string) => request<any>(`/vendor/admin/${id}/toggle-lock`, { method: 'PATCH' }),
  updateVendorByAdmin: (id: string, data: any) =>
    request<any>(`/vendor/admin/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  disburseVendorAdvance: (poId: string, formData: FormData) =>
    request<any>(`/vendor/admin/po/${poId}/disburse-advance`, { method: 'POST', body: formData }),
  settleVendorBalance: (poId: string, formData: FormData) =>
    request<any>(`/vendor/admin/po/${poId}/settle-balance`, { method: 'POST', body: formData }),
  markVendorPOReachedHub: (poId: string) =>
    request<any>(`/vendor/admin/po/${poId}/reached-hub`, { method: 'POST' }),
  allotVendorPOVehicle: (
    poId: string,
    data: FormData | {
      dispatchVehicleNumber: string;
      transporterName?: string;
      driverPhone?: string;
      allotmentNotes?: string;
      biltyFile?: File;
    }
  ) => {
    const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
    return request<any>(`/vendor/admin/po/${poId}/allot-vehicle`, {
      method: 'POST',
      body: isForm ? data : JSON.stringify(data),
    });
  },
  removeVendorPOVehicle: (poId: string) =>
    request<any>(`/vendor/admin/po/${poId}/vehicle`, { method: 'DELETE' }),
  shiftVendorPOVehicle: (poId: string, targetPoId: string) =>
    request<any>(`/vendor/admin/po/${poId}/shift-vehicle`, {
      method: 'POST',
      body: JSON.stringify({ targetPoId }),
    }),
  getRemovedVehicles: () => request<any[]>('/vendor/admin/removed-vehicles'),
  restoreRemovedVehicleToPO: (targetPoId: string, data: { tripId?: string; sourcePoId?: string }) =>
    request<any>(`/vendor/admin/po/${targetPoId}/restore-vehicle`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Field Work & Seller Management
  getFieldEmployeeDashboard: () => request<any>('/field/dashboard/employee'),
  getFieldAdminDashboard: () => request<any>('/field/dashboard/admin'),
  getFieldAreas: () => request<any[]>('/field/areas'),
  getAreaAssignmentHistory: (areaId?: string) =>
    request<any>(`/field/areas/history${areaId && areaId !== 'ALL' ? `?areaId=${encodeURIComponent(areaId)}` : ''}`),
  createFieldArea: (data: any) => request<any>('/field/areas', { method: 'POST', body: JSON.stringify(data) }),
  updateFieldArea: (id: string, data: any) => request<any>(`/field/areas/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  assignFieldArea: (data: {
    employeeId: string;
    areaId?: string;
    areaIds?: string[];
    notes?: string;
    isPrimary?: boolean;
    replaceExisting?: boolean;
  }) =>
    request<any>('/field/areas/assign', { method: 'POST', body: JSON.stringify(data) }),
  resolveAreaConflictPrimary: (areaId: string, data: { primaryEmployeeId: string; removeOtherAssignments?: boolean; notes?: string }) =>
    request<any>(`/field/areas/${encodeURIComponent(areaId)}/resolve-primary`, { method: 'POST', body: JSON.stringify(data) }),
  reassignAreaCustomers: (areaId: string, data: { employeeId: string; buyerIds?: string[]; reason?: string }) =>
    request<any>(`/field/areas/${encodeURIComponent(areaId)}/reassign-customers`, { method: 'POST', body: JSON.stringify(data) }),
  removeFieldAreaAssignment: (id: string) => request<any>(`/field/areas/assignment/${id}`, { method: 'DELETE' }),
  getMyFieldTrackingSession: () => request<any>('/field/tracking/my-session'),
  startFieldTracking: (data: any) =>
    request<any>('/field/tracking/start', { method: 'POST', body: JSON.stringify(data) }),
  pingFieldTracking: (data: any) =>
    request<any>('/field/tracking/ping', { method: 'POST', body: JSON.stringify(data) }),
  stopFieldTracking: (data?: { sessionId?: string; employeeId?: string }) =>
    request<any>('/field/tracking/stop', { method: 'POST', body: JSON.stringify(data || {}) }),
  getActiveEmployeeFieldSessions: () => request<any>('/field/tracking/active'),
  getFieldWorkTargets: (params?: { date?: string; employeeId?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.employeeId) qs.set('employeeId', params.employeeId);
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString();
    return request<any>(`/field/targets${query ? `?${query}` : ''}`);
  },
  upsertFieldWorkTarget: (data: {
    id?: string;
    employeeId: string;
    areaId: string;
    title: string;
    targetDate?: string;
    targetShops?: number;
    targetOrders?: number;
    targetAmount?: number;
    notes?: string;
  }) => request<any>('/field/targets', { method: 'POST', body: JSON.stringify(data) }),
  completeFieldWorkTarget: (
    id: string,
    data: {
      lat?: number;
      lng?: number;
      completedShops?: number;
      achievedAmount?: number;
      completionRemarks?: string;
    }
  ) => request<any>(`/field/targets/${id}/complete`, { method: 'POST', body: JSON.stringify(data) }),
  deleteFieldWorkTarget: (id: string) =>
    request<any>(`/field/targets/${id}`, { method: 'DELETE' }),
  getFieldSellers: (params: string = '') => request<any[]>(`/field/sellers${params}`),
  createFieldSeller: (data: any) => request<any>('/field/sellers', { method: 'POST', body: JSON.stringify(data) }),
  verifyFieldSeller: (id: string) => request<any>(`/field/sellers/${id}/verify`, { method: 'POST' }),
  getFieldVisits: (params: string = '') => request<any[]>(`/field/visits${params}`),
  createFieldVisit: (formData: FormData | any) => {
    const isForm = typeof FormData !== 'undefined' && formData instanceof FormData;
    return request<any>('/field/visits', {
      method: 'POST',
      body: isForm ? formData : JSON.stringify(formData),
    });
  },
  getDailyFieldReports: (params: string = '') => request<any[]>(`/field/reports${params}`),
  submitDailyFieldReport: (data: any) => request<any>('/field/reports', { method: 'POST', body: JSON.stringify(data) }),
  reviewDailyFieldReport: (id: string, data: { status: 'APPROVED' | 'REJECTED'; reviewComments?: string }) =>
    request<any>(`/field/reports/${id}/review`, { method: 'POST', body: JSON.stringify(data) }),
  linkPurchaseConversion: (data: { sellerId: string; orderId?: string; purchaseAmount?: number }) =>
    request<any>('/field/conversions/link-purchase', { method: 'POST', body: JSON.stringify(data) }),
  getMyPerformancePoints: () => request<any>('/field/points/my'),
  getFieldLeaderboard: () => request<any>('/field/points/leaderboard'),
  adjustFieldPoints: (data: { employeeId: string; points: number; reason: string; monthYear?: string }) =>
    request<any>('/field/points/adjust', { method: 'POST', body: JSON.stringify(data) }),

  // Seller Business & Purchase Tracking
  getMyRegisteredSellersBusiness: (params: string = '') => request<any>(`/field/seller-business/my-sellers${params}`),
  getSellerBusinessProfile: (id: string) => request<any>(`/field/seller-business/seller/${id}`),
  getMonthlySellerBusiness: (params: string = '') => request<any>(`/field/seller-business/monthly-summary${params}`),
  getEmployeeSalesPerformance: (params: string = '') => request<any>(`/field/seller-business/my-performance${params}`),
  getSellerOrders: (params: string = '') => request<any[]>(`/field/seller-business/orders${params}`),
  createSellerOrder: (data: any) => request<any>('/field/seller-business/orders', { method: 'POST', body: JSON.stringify(data) }),
  getAdminBusinessOverview: () => request<any>('/field/seller-business/admin/overview'),
  getAdminEmployeePerformance: () => request<any[]>('/field/seller-business/admin/employees'),
  getAdminAreaPerformance: () => request<any[]>('/field/seller-business/admin/areas'),
  getAdminSellerReports: (params: string = '') => request<any[]>(`/field/seller-business/admin/sellers${params}`),
  getAdminMonthlyReport: (params: string = '') => request<any>(`/field/seller-business/admin/monthly-report${params}`),
  transferSellerAttribution: (data: { sellerId: string; toEmployeeId: string; reason?: string }) =>
    request<any>('/field/seller-business/admin/transfer-seller', { method: 'POST', body: JSON.stringify(data) }),

  // Live Truck Tracking & Driver Management
  getActiveTruckTrips: () => request<any[]>('/tracking/active-trips'),
  getTruckTripById: (id: string) => request<any>(`/tracking/trips/${id}`),
  createTruckTrip: (data: any) =>
    request<any>('/tracking/trips', { method: 'POST', body: JSON.stringify(data) }),
  revokeTruckTripToken: (id: string) =>
    request<any>(`/tracking/trips/${id}/revoke-token`, { method: 'POST' }),
  regenerateTruckTripToken: (id: string) =>
    request<any>(`/tracking/trips/${id}/regenerate-token`, { method: 'POST' }),
  verifyTruckTripDelivery: (id: string, proofId?: string) =>
    request<any>(`/tracking/trips/${id}/verify-delivery`, { method: 'POST', body: JSON.stringify({ proofId }) }),
  removeTruckTripFromMap: (id: string) =>
    request<any>(`/tracking/trips/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  shiftTruckTripToPO: (id: string, targetPoId: string) =>
    request<any>(`/tracking/trips/${encodeURIComponent(id)}/shift-po`, {
      method: 'POST',
      body: JSON.stringify({ targetPoId }),
    }),
  searchTrackingLocations: (query: string) =>
    request<any[]>(`/tracking/search-locations?q=${encodeURIComponent(query)}`),
  calculateTrackingRoute: (data: { originLat: number; originLng: number; destLat: number; destLng: number }) =>
    request<any>('/tracking/calculate-route', { method: 'POST', body: JSON.stringify(data) }),

  // Driver Public API (Token Based - No login required)
  driverGetTrip: async (token: string) => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to load driver tracking details');
    }
    return res.json();
  },
  driverRecordConsent: async (token: string) => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}/consent`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to record GPS consent');
    return res.json();
  },
  driverPostAction: async (token: string, data: any) => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Action failed');
    }
    return res.json();
  },
  driverPingGPS: async (token: string, data: any) => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'GPS ping failed');
    }
    return res.json();
  },
  driverReportApkStatus: async (token: string, event: 'DOWNLOAD_CLICKED' | 'APK_ACTIVE') => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}/apk-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
    });
    if (!res.ok) return null;
    return res.json();
  },
  driverUploadProof: async (token: string, formData: FormData) => {
    const res = await fetch(`${API_BASE}/tracking/driver/${token}/delivery-proof`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Upload failed');
    }
    return res.json();
  },

  // ==========================================
  // BUYER PORTAL & ADMIN BUYER MANAGEMENT APIS
  // ==========================================
  // Buyer Self Portal (Strict Read-Only)
  getMyBuyerProfile: () => request<any>('/buyers/me/profile'),
  getMyBuyerDashboard: () => request<any>('/buyers/me/dashboard'),
  getMyBuyerPurchases: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/me/purchases${qs}`);
  },
  getMyBuyerPurchaseDetail: (id: string) => request<any>(`/buyers/me/purchases/${id}`),
  getMyBuyerFruitBreakdown: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/me/fruit-breakdown${qs}`);
  },
  getMyBuyerBills: () => request<any>('/buyers/me/bills'),
  getMyBuyerBillById: (id: string) => request<any>(`/buyers/me/bills/${id}`),
  getMyBuyerPayments: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/me/payments${qs}`);
  },
  getMyBuyerDues: () => request<any>('/buyers/me/dues'),
  downloadBuyerBillPdfUrl: (id: string, isAdmin = false) => {
    const token = localStorage.getItem('safal_token') || '';
    const basePath = isAdmin ? `/buyers/admin/bills/${id}/pdf` : `/buyers/me/bills/${id}/pdf`;
    return `${API_BASE}${basePath}?token=${encodeURIComponent(token)}`;
  },

  // Admin / Staff Buyer Management
  getBuyersDirectory: () => request<any>('/buyers/admin/directory'),
  getAllBuyersAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/buyers${qs}`);
  },
  getBuyerDetailAdmin: (id: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/buyers/${id}${qs}`);
  },
  createBuyerAdmin: (data: any) =>
    request<any>('/buyers/admin/buyers', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  updateBuyerAdmin: (id: string, data: any) =>
    request<any>(`/buyers/admin/buyers/${id}`, {
      method: 'PUT',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  toggleBuyerStatusAdmin: (id: string, status?: string) =>
    request<any>(`/buyers/admin/buyers/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  resetBuyerPasswordAdmin: (id: string, newPassword: string) =>
    request<any>(`/buyers/admin/buyers/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),
  recordBuyerSaleAdmin: (data: any) =>
    request<any>('/buyers/admin/sales', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  recordBuyerPaymentAdmin: (data: any) =>
    request<any>('/buyers/admin/payments', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  deleteBuyerOrderAdmin: (id: string, sourceType?: string) => {
    const qs = sourceType ? `?sourceType=${encodeURIComponent(sourceType)}` : '';
    return request<any>(`/buyers/admin/orders/${encodeURIComponent(id)}${qs}`, { method: 'DELETE' });
  },
  getAllBuyerTransactionsAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/transactions${qs}`);
  },
  getAllBuyerBillsAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/bills${qs}`);
  },
  getAllBuyerPaymentsAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/payments${qs}`);
  },
  getAllOutstandingDuesAdmin: () => request<any>('/buyers/admin/dues'),
  getBuyerAnalyticsAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/buyers/admin/analytics${qs}`);
  },
  getAdminMonthlyAttendanceReport: (params: Record<string, string>) => {
    const qs = '?' + new URLSearchParams(params).toString();
    return request<any>(`/attendance/admin/monthly-report${qs}`);
  },
  getAdminMonthlyAttendanceReportDownloadUrl: (params: Record<string, string>) => {
    const token = localStorage.getItem('safal_token') || '';
    const qs = new URLSearchParams({ ...params, token }).toString();
    return `${API_BASE}/attendance/admin/monthly-report?${qs}`;
  },
  getAttendanceHolidays: (month?: string) =>
    request<any>(`/attendance/holidays${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  createAttendanceHoliday: (data: any) =>
    request<any>('/attendance/admin/holidays', { method: 'POST', body: JSON.stringify(data) }),
  deleteAttendanceHoliday: (id: string) =>
    request<any>(`/attendance/admin/holidays/${id}`, { method: 'DELETE' }),

  // ==========================================
  // SALES EMPLOYEE BRM & ADMIN SALES TEAM APIS
  // ==========================================
  getSalesEmployeeDashboard: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/me/dashboard${qs}`);
  },
  getMySalesBuyersAndLeads: () => request<any>('/sales-team/me/buyers'),
  registerSalesLead: (data: any) =>
    request<any>('/sales-team/me/leads', { method: 'POST', body: JSON.stringify(data) }),
  updateMySalesLeadStatus: (id: string, data: any) =>
    request<any>(`/sales-team/me/leads/${id}/status`, { method: 'PATCH', body: JSON.stringify(data) }),
  getAssignedBuyerDetailForEmployee: (id: string) => request<any>(`/sales-team/me/buyers/${id}`),
  getMySalesFollowUps: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/me/followups${qs}`);
  },
  createMySalesFollowUp: (data: any) =>
    request<any>('/sales-team/me/followups', { method: 'POST', body: JSON.stringify(data) }),
  updateMySalesFollowUp: (id: string, data: any) =>
    request<any>(`/sales-team/me/followups/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  getMySalesOrderRequests: () => request<any>('/sales-team/me/order-requests'),
  createMySalesOrderRequest: (data: any) =>
    request<any>('/sales-team/me/order-requests', { method: 'POST', body: JSON.stringify(data) }),
  getMySalesPerformance: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/me/performance${qs}`);
  },
  getMySalesNotifications: () => request<any>('/sales-team/me/notifications'),
  markMySalesNotificationsRead: () =>
    request<any>('/sales-team/me/notifications/read', { method: 'PATCH' }),

  // Admin Sales Team Management
  getAdminSalesOverview: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/admin/overview${qs}`);
  },
  createSalesEmployeeAdmin: (data: any) =>
    request<any>('/sales-team/admin/employees', { method: 'POST', body: JSON.stringify(data) }),
  updateSalesEmployeePermissionsAdmin: (id: string, data: any) =>
    request<any>(`/sales-team/admin/employees/${id}/permissions`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  getBuyerAssignmentsAdmin: () => request<any>('/sales-team/admin/assignments'),
  assignBuyerToEmployeeAdmin: (data: any) =>
    request<any>('/sales-team/admin/assignments', { method: 'POST', body: JSON.stringify(data) }),
  transferCustomersAdmin: (data: {
    buyerIds: string[];
    employeeId: string;
    reason?: string;
    transferNotes?: string;
    transferType?: 'INDIVIDUAL' | 'BULK';
  }) =>
    request<any>('/sales-team/admin/transfers', { method: 'POST', body: JSON.stringify(data) }),
  getCustomerTransferHistoryAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/admin/transfers/history${qs}`);
  },
  previewExistingCustomerMappingAdmin: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/sales-team/admin/map-existing/preview${qs}`);
  },
  confirmExistingCustomerMappingAdmin: (data: {
    decisions: Array<{
      buyerId: string;
      targetEmployeeId?: string | null;
      fieldAreaId?: string | null;
      allowOverwrite?: boolean;
    }>;
    reason?: string;
  }) =>
    request<any>('/sales-team/admin/map-existing/confirm', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  convertLeadToBuyerAdmin: (id: string, data: any = {}) =>
    request<any>(`/sales-team/admin/leads/${id}/convert-to-buyer`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  reviewSalesOrderRequestAdmin: (id: string, data: any) =>
    request<any>(`/sales-team/admin/order-requests/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateSalesScoringConfigAdmin: (data: any) =>
    request<any>('/sales-team/admin/scoring-config', { method: 'PUT', body: JSON.stringify(data) }),
  adjustSalesPerformancePointsAdmin: (data: any) =>
    request<any>('/sales-team/admin/performance/adjust', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  approvePerformanceIncentiveAdmin: (id: string, data: any = {}) =>
    request<any>(`/sales-team/admin/performance/${id}/approve-incentive`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Universal Employee Inventory Management & Central Ledger
  getInventoryOverview: () => request<any>('/inventory/overview'),
  getInventoryWarehouses: () => request<any>('/inventory/warehouses'),
  createInventoryWarehouse: (data: any) =>
    request<any>('/inventory/warehouses', { method: 'POST', body: JSON.stringify(data) }),
  getInventoryReferences: () => request<any>('/inventory/references'),
  getStockAvailability: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/inventory/availability${qs}`);
  },
  submitStockInward: (data: any) =>
    request<any>('/inventory/inward', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  submitStockOutward: (data: any) =>
    request<any>('/inventory/outward', { method: 'POST', body: JSON.stringify(data) }),
  submitStockVerification: (data: any) =>
    request<any>('/inventory/verification', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  submitInventoryQC: (data: any) =>
    request<any>('/inventory/qc', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  submitStockTransfer: (data: any) =>
    request<any>('/inventory/transfer', { method: 'POST', body: JSON.stringify(data) }),
  confirmInventoryTransferDispatch: (id: string) =>
    request<any>(`/inventory/transfer/${id}/dispatch`, { method: 'POST' }),
  confirmInventoryTransferReceive: (id: string) =>
    request<any>(`/inventory/transfer/${id}/receive`, { method: 'POST' }),
  submitInventoryDamage: (data: any) =>
    request<any>('/inventory/damage', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  getMyInventoryHistory: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/inventory/my-history${qs}`);
  },
  getAdminInventoryTransactions: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<any>(`/inventory/admin/transactions${qs}`);
  },
  approveInventoryTransactionAdmin: (id: string) =>
    request<any>(`/inventory/admin/transactions/${id}/approve`, { method: 'POST' }),
  rejectInventoryTransactionAdmin: (id: string, reason: string) =>
    request<any>(`/inventory/admin/transactions/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};

