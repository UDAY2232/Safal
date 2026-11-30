import React, { useState, useEffect } from 'react';
import { getStoredFruitRates } from '../utils/pricingHelper';
import {
  X,
  ArrowRight,
  ShoppingCart,
  DollarSign,
  Calendar,
  Truck,
  FileText,
  Plus,
  Trash2,
  Phone,
  User,
  MapPin,
  Sparkles,
  ShieldCheck,
  Camera,
  Upload,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Eye,
  Receipt,
  Smartphone,
  Building2,
} from 'lucide-react';
import { api } from '../services/api';
import { Supplier } from '../types';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../utils/watermark';

interface CreatePOModalProps {
  onClose: () => void;
  onSuccess: (message?: string) => void;
  mode?: 'PO' | 'CD';
}

export interface CDLineItem {
  id: string;
  fruitName: string;
  varietyGrade: string;
  quantity: string | number;
  unit: string;
  ratePerUnit: string | number;
  lineTotal: number;
}

export const CreatePOModal: React.FC<CreatePOModalProps> = ({ onClose, onSuccess, mode }) => {
  const { user } = useAuth();
  const isEmployee = user?.role === 'EMPLOYEE';
  const isCD = mode === 'CD' || isEmployee;

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [registeredVendors, setRegisteredVendors] = useState<any[]>([]);
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [supplierName, setSupplierName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderPersonName, setOrderPersonName] = useState(() => {
    if (user?.name) {
      return user.role === 'ADMIN' ? `${user.name} (Admin)` : user.name;
    }
    return 'Shanker (Admin)';
  });
  const [poDate, setPoDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderPersonPlace, setOrderPersonPlace] = useState('');
  const [totalAmount, setTotalAmount] = useState<string>('');
  const [advanceAmount, setAdvanceAmount] = useState<string>('0');
  const [pendingAmount, setPendingAmount] = useState<string>('');
  const [manualTotalOverride, setManualTotalOverride] = useState(false);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Payment Proof Attachment State (Mandatory when Paid Amount > ₹0)
  const [paymentProofMode, setPaymentProofMode] = useState<'PHONEPE' | 'CASH' | 'BANK'>('PHONEPE');
  const [cdProofFile, setCdProofFile] = useState<File | null>(null);
  const [cdProofPreview, setCdProofPreview] = useState<string>('');
  const [cdProofOriginalSize, setCdProofOriginalSize] = useState<number | null>(null);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [showFullProofPreview, setShowFullProofPreview] = useState(false);

  const handleProofFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const rawFile = e.target.files[0];
      try {
        setIsProcessingImage(true);
        const isImage = (rawFile.type && rawFile.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif|bmp|tiff?|gif)$/i.test(rawFile.name);
        if (isImage) {
          const { file: optimizedFile, previewUrl, originalSize } = await compressImageFile(rawFile, 1400, 0.80);
          setCdProofFile(optimizedFile);
          setCdProofPreview(previewUrl);
          setCdProofOriginalSize(originalSize);
        } else {
          setCdProofFile(rawFile);
          setCdProofPreview('');
          setCdProofOriginalSize(rawFile.size);
        }
        setError('');
      } catch (err) {
        setCdProofFile(rawFile);
        setCdProofOriginalSize(rawFile.size);
        if (rawFile.type && rawFile.type.startsWith('image/')) {
          setCdProofPreview(URL.createObjectURL(rawFile));
        }
      } finally {
        setIsProcessingImage(false);
      }
    }
  };

  const handleRemoveProof = () => {
    setCdProofFile(null);
    setCdProofPreview('');
    setCdProofOriginalSize(null);
  };

  // Multi-Item rows support for employee CD creation: starts with 1 item by default, employee adds more via + button
  const [items, setItems] = useState<CDLineItem[]>([
    { id: '1', fruitName: '', varietyGrade: 'Grade A', quantity: '', unit: 'BOX', ratePerUnit: '', lineTotal: 0 },
  ]);

  useEffect(() => {
    async function loadSuppliers() {
      try {
        const [list, vList] = await Promise.all([
          api.getSuppliers(),
          !isCD ? api.getAllVendors().catch(() => []) : Promise.resolve([]),
        ]);
        setSuppliers(list);
        setRegisteredVendors(Array.isArray(vList) ? vList : []);
        if (user?.role === 'VENDOR' && Array.isArray(vList)) {
          const myVendor = vList.find((v: any) => v.id === user.vendorProfile?.id || v.userId === user.id);
          if (myVendor) {
            setSelectedVendorId(myVendor.id);
            setSupplierName(myVendor.businessName);
            if (myVendor.phone) setCustomerPhone(myVendor.phone);
            if (myVendor.primaryLocation) {
              setDeliveryAddress(`${myVendor.primaryLocation} Regional Hub Receiving Desk`);
              setOrderPersonPlace(`${myVendor.primaryLocation} Hub`);
            }
          }
        } else if (list.length > 0 && !supplierName && !isCD && (!vList || vList.length === 0)) {
          setSupplierName(list[0].name);
        }
      } catch {}
    }
    loadSuppliers();
  }, [isCD]);

  const handleVendorSelect = (vendorProfileId: string) => {
    setSelectedVendorId(vendorProfileId);
    if (!vendorProfileId) return;
    const v = registeredVendors.find((item) => item.id === vendorProfileId || item.vendorId === vendorProfileId);
    if (v) {
      setSupplierName(v.businessName);
      if (v.phone) setCustomerPhone(v.phone);
      if (v.primaryLocation) {
        setDeliveryAddress(`${v.primaryLocation} Regional Hub Receiving Desk`);
        setOrderPersonPlace(`${v.primaryLocation} Hub`);
      }
      const curTot = Number(totalAmount) || 0;
      if (curTot > 0) {
        const adv = Math.round(curTot * 0.70);
        setAdvanceAmount(String(adv));
        setPendingAmount(String(curTot - adv));
      }
    }
  };

  // Handle item updates and auto-compute line totals and totalAmount
  const handleItemChange = (index: number, field: keyof CDLineItem, val: any) => {
    setItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: val };

      if (field === 'fruitName' && (!item.ratePerUnit || Number(item.ratePerUnit) === 0)) {
        const rates = getStoredFruitRates();
        const fname = String(val).toLowerCase();
        if (fname.includes('apple')) {
          item.ratePerUnit = String(rates.apples.layer4L);
          if (!item.varietyGrade || item.varietyGrade === 'Grade A') item.varietyGrade = '4L (Large)';
        } else if (fname.includes('pomegranate')) {
          item.ratePerUnit = String(rates.pomegranate);
          if (!item.varietyGrade || item.varietyGrade === 'Grade A') item.varietyGrade = 'Export Grade A';
        } else if (fname.includes('watermelon')) {
          item.ratePerUnit = String(rates.watermelon);
          item.unit = 'TON';
        } else if (fname.includes('muskmelon')) {
          item.ratePerUnit = String(rates.muskmelon);
          item.unit = 'TON';
        } else if (fname.includes('banana')) {
          item.ratePerUnit = String(rates.banana);
        } else if (fname.includes('orange')) {
          item.ratePerUnit = String(rates.orange);
        } else if (fname.includes('plum')) {
          item.ratePerUnit = String(rates.plum);
        }
      } else if (field === 'varietyGrade' && String(item.fruitName).toLowerCase().includes('apple')) {
        const rates = getStoredFruitRates();
        const vgrade = String(val);
        if (vgrade.includes('5L')) item.ratePerUnit = String(rates.apples.layer5L);
        else if (vgrade.toLowerCase().includes('roll')) item.ratePerUnit = String(rates.apples.roll);
        else if (vgrade.includes('4L')) item.ratePerUnit = String(rates.apples.layer4L);
      }

      const qty = Number(item.quantity) || 0;
      const rate = Number(item.ratePerUnit) || 0;
      item.lineTotal = qty * rate;
      updated[index] = item;

      // Auto-compute totalAmount from items sum unless manually overridden
      const itemsSum = updated.reduce((sum, it) => sum + (it.lineTotal > 0 ? it.lineTotal : 0), 0);
      if (!manualTotalOverride && itemsSum > 0) {
        setTotalAmount(String(itemsSum));
        if (!isCD) {
          const adv = Math.round(itemsSum * 0.70);
          setAdvanceAmount(String(adv));
          setPendingAmount(String(itemsSum - adv));
        }
      }

      return updated;
    });
  };

  const addItemRow = () => {
    const nextId = String(items.length + 1);
    setItems((prev) => [
      ...prev,
      { id: nextId, fruitName: '', varietyGrade: 'Grade A', quantity: '', unit: 'BOX', ratePerUnit: '', lineTotal: 0 },
    ]);
  };

  const addAppleLayerItems = () => {
    const rates = getStoredFruitRates();
    setItems((prev) => {
      const existing = prev.filter((it) => it.fruitName.trim() || Number(it.quantity) > 0);
      const nextId = existing.length + 1;
      return [
        ...existing,
        {
          id: String(nextId),
          fruitName: 'Kashmir Apples',
          varietyGrade: '4L (Large)',
          quantity: '',
          unit: 'BOX',
          ratePerUnit: String(rates.apples.layer4L),
          lineTotal: 0,
        },
        {
          id: String(nextId + 1),
          fruitName: 'Kashmir Apples',
          varietyGrade: '5L (Medium)',
          quantity: '',
          unit: 'BOX',
          ratePerUnit: String(rates.apples.layer5L),
          lineTotal: 0,
        },
        {
          id: String(nextId + 2),
          fruitName: 'Kashmir Apples',
          varietyGrade: 'Roll (Running)',
          quantity: '',
          unit: 'BOX',
          ratePerUnit: String(rates.apples.roll),
          lineTotal: 0,
        },
      ];
    });
  };

  const removeItemRow = (index: number) => {
    if (items.length <= 1) return;
    setItems((prev) => {
      const updated = prev.filter((_, i) => i !== index);
      const itemsSum = updated.reduce((sum, it) => sum + (it.lineTotal > 0 ? it.lineTotal : 0), 0);
      if (!manualTotalOverride && itemsSum > 0) {
        setTotalAmount(String(itemsSum));
      }
      return updated;
    });
  };

  const currentTotal = Number(totalAmount) || 0;
  const currentAdvance = Number(advanceAmount) || 0;
  const computedPending =
    pendingAmount !== '' ? Number(pendingAmount) : Math.max(0, currentTotal - currentAdvance);

  const handleSubmit = async (submitForApproval: boolean) => {
    if (!supplierName.trim()) {
      setError(isCD ? 'Please enter Customer / Shop Name' : 'Please enter or select a supplier name');
      return;
    }

    // Filter valid items
    const validItems = items.filter((it) => it.fruitName.trim().length > 0);
    const finalItemsTotal = validItems.reduce((sum, it) => sum + it.lineTotal, 0);
    const finalGrandTotal = currentTotal > 0 ? currentTotal : finalItemsTotal;

    if (finalGrandTotal <= 0) {
      setError(isCD ? 'Please enter fruit items or a valid Total CD Value greater than 0' : 'Please enter a valid Total PO Amount greater than 0');
      return;
    }

    // Strict Requirement: Payment Proof is strictly mandatory for Customer Due creation
    if (isCD && !cdProofFile) {
      setError(`Payment Proof (${paymentProofMode === 'PHONEPE' ? 'PhonePe screenshot' : paymentProofMode === 'CASH' ? 'Cash bill slip' : 'Payment receipt'}) is mandatory for Customer Due creation.`);
      return;
    }

    try {
      setIsSubmitting(true);
      setError('');

      // Find matching supplier or pass manual name
      const matched = suppliers.find(
        (s) => s.id === supplierName || s.name.toLowerCase() === supplierName.trim().toLowerCase()
      );
      const finalSupplierId = matched ? matched.id : supplierName.trim();

      // Format payload items
      const payloadItems =
        validItems.length > 0
          ? validItems.map((it) => ({
              fruitName: it.fruitName.trim(),
              category: 'Fresh Fruits',
              varietyGrade: it.varietyGrade || 'Grade A',
              quantity: Number(it.quantity) || 1,
              unit: it.unit || 'BOX',
              ratePerUnit: Number(it.ratePerUnit) || (finalGrandTotal / (Number(it.quantity) || 1)),
              discountPercent: 0,
              taxPercent: 0,
              lineTotal: it.lineTotal > 0 ? it.lineTotal : finalGrandTotal,
            }))
          : [
              {
                fruitName: 'Assorted Fruits Consignment',
                category: 'Fresh Fruits',
                varietyGrade: 'Grade A',
                quantity: 1,
                unit: 'LOT',
                ratePerUnit: finalGrandTotal,
                discountPercent: 0,
                taxPercent: 0,
                lineTotal: finalGrandTotal,
              },
            ];

      const fruitSummary =
        validItems.length > 0
          ? validItems.map((it) => `${it.fruitName} (${it.quantity} ${it.unit})`).join(', ')
          : 'Wholesale Fruit Procurement';

      if (cdProofFile) {
        const fd = new FormData();
        fd.append('supplierId', finalSupplierId);
        if (selectedVendorId) fd.append('vendorProfileId', selectedVendorId);
        fd.append('isVendor', String(Boolean(selectedVendorId)));
        fd.append('customerPhone', customerPhone.trim());
        fd.append('orderPersonName', orderPersonName.trim());
        fd.append('poDate', poDate || new Date().toISOString());
        if (expectedDeliveryDate) fd.append('expectedDeliveryDate', expectedDeliveryDate);
        fd.append('deliveryAddress', deliveryAddress.trim());
        fd.append('orderPersonPlace', orderPersonPlace.trim() || 'Hanamkonda');
        fd.append('grandTotal', String(finalGrandTotal));
        fd.append('totalAmount', String(finalGrandTotal));
        fd.append('advanceAmount', String(currentAdvance));
        fd.append('pendingAmount', String(computedPending));
        fd.append('fruitName', fruitSummary);
        fd.append('notes', notes.trim());
        fd.append('isCD', String(isCD));
        fd.append('type', isCD ? 'CD' : 'PO');
        fd.append('submitForApproval', String(submitForApproval));
        fd.append('items', JSON.stringify(payloadItems));
        fd.append('paymentProof', cdProofFile);
        fd.append('paymentMode', paymentProofMode);
        fd.append(
          'paymentProofNotes',
          `${paymentProofMode === 'PHONEPE' ? 'PhonePe UPI Screenshot' : paymentProofMode === 'CASH' ? 'Cash Bill Slip' : 'Bank Slip'} attached at CD creation by ${orderPersonName.trim()}`
        );
        await api.createPurchaseOrder(fd);
      } else {
        await api.createPurchaseOrder({
          supplierId: finalSupplierId,
          vendorProfileId: selectedVendorId || undefined,
          isVendor: Boolean(selectedVendorId),
          customerPhone: customerPhone.trim(),
          orderPersonName: orderPersonName.trim(),
          poDate: poDate || new Date().toISOString(),
          expectedDeliveryDate: expectedDeliveryDate || null,
          deliveryAddress: deliveryAddress.trim(),
          orderPersonPlace: orderPersonPlace.trim() || 'Hanamkonda',
          grandTotal: finalGrandTotal,
          totalAmount: finalGrandTotal,
          advanceAmount: currentAdvance,
          pendingAmount: computedPending,
          fruitName: fruitSummary,
          notes: notes.trim(),
          isCD: isCD,
          type: isCD ? 'CD' : 'PO',
          items: payloadItems,
          submitForApproval,
        });
      }

      onSuccess(
        submitForApproval
          ? isCD
            ? 'Customer Due (CD) created and submitted successfully!'
            : 'Purchase order submitted for approval successfully!'
          : isCD
          ? 'Customer Due (CD) draft saved successfully!'
          : 'Purchase order draft saved successfully!'
      );
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create customer due record');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal !w-[920px] max-w-[96vw] max-h-[92vh] flex flex-col p-4 sm:p-6 overflow-hidden rounded-3xl shadow-2xl my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="modal-header pb-3 border-b border-gray-100 flex-shrink-0">
          <div>
            <span className="eyebrow flex items-center gap-1.5 text-emerald-700 font-bold uppercase tracking-wider text-xs">
              <ShoppingCart size={15} /> {isCD ? 'NEW CUSTOMER DUE (CD)' : 'NEW PURCHASE ORDER'}
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-gray-900 mt-1 font-['Manrope']">
              {isCD ? 'Create CD [Customer Due]' : 'Create Fruit Procurement Order'}
            </h2>
            <p className="text-[11px] text-gray-500 mt-0.5">
              {isCD
                ? 'Enter customer details, order fruit items, and upfront payment. Due is given 1-day settlement window.'
                : 'Procurement details and supplier order items.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-gray-400 hover:text-gray-700 p-1.5 rounded-xl hover:bg-gray-100 transition"
          >
            <X size={20} />
          </button>
        </div>

        {error && (
          <div className="my-2 p-3 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="overflow-y-auto flex-1 pr-1 py-3 space-y-4 text-xs">
          {/* Section 1: Customer & Shop Details */}
          <div className="p-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl space-y-3">
            <h3 className="font-extrabold text-xs text-[#064D2B] uppercase tracking-wider flex items-center gap-2">
              <User size={15} /> {isCD ? 'Customer / Buyer & Shop Details' : 'Customer & Shop Details'}
            </h3>

            {!isCD && registeredVendors.length > 0 && (
              <div className="p-3 bg-white border-2 border-emerald-500/30 rounded-xl space-y-1.5 shadow-2xs">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black text-[#064D2B] uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-emerald-700" /> Select Registered Vendor Partner (KYC Verified)
                  </label>
                  <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    70% Auto-Advance Policy
                  </span>
                </div>
                <select
                  value={selectedVendorId}
                  onChange={(e) => handleVendorSelect(e.target.value)}
                  className="w-full h-10 px-3 border border-emerald-300 rounded-xl text-xs font-bold text-gray-900 bg-emerald-50/30 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="">-- Manual Supplier or Select Registered Vendor --</option>
                  {registeredVendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.vendorId} • {v.businessName} ({v.primaryLocation} Hub) - {v.contactPerson}
                    </option>
                  ))}
                </select>
                {selectedVendorId && (
                  <p className="text-[10px] text-emerald-700 font-semibold flex items-center gap-1">
                    ✓ Linked to Vendor Portal. Vendor will receive this PO for post-dispatch verification.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              {/* Customer / Shop Name */}
              <div className="md:col-span-2">
                <label className="block text-gray-700 font-bold mb-1">
                  Buyer Name *
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  {...(!isCD ? { list: 'suppliers-datalist' } : {})}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder={isCD ? 'e.g. Balaji Fruit Shop / Retailer / Buyer Name' : 'e.g. Royal Fruit Traders / Buyer Name'}
                  className="w-full h-10 px-3 border border-emerald-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none shadow-2xs"
                  required
                />
                {!isCD && (
                  <datalist id="suppliers-datalist">
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.category}
                      </option>
                    ))}
                  </datalist>
                )}
              </div>

              {/* Customer Phone */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center gap-1">
                  <Phone size={12} className="text-emerald-700" />
                  <span>{isCD ? 'Buyer Phone / Contact' : 'Customer Phone / Contact'}</span>
                </label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="w-full h-10 px-3 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 bg-white focus:border-emerald-600 focus:outline-none shadow-2xs"
                />
              </div>

              {/* Order Date */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center gap-1">
                  <Calendar size={12} className="text-emerald-700" />
                  <span>{isCD ? 'CD Order Date *' : 'PO Date *'}</span>
                </label>
                <input
                  type="date"
                  value={poDate}
                  onChange={(e) => setPoDate(e.target.value)}
                  className="w-full h-10 px-3 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none shadow-2xs"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {/* Employee (Staff) / Created By */}
              <div>
                <label className="block text-gray-700 font-bold mb-1">
                  Order Taken By (Staff / Admin) *
                </label>
                <input
                  type="text"
                  value={orderPersonName}
                  onChange={(e) => setOrderPersonName(e.target.value)}
                  placeholder="e.g. Shanker (Admin)"
                  className="w-full h-10 px-3 border border-emerald-300 rounded-xl text-xs font-bold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none shadow-2xs"
                  required
                />
              </div>

              {/* Customer Area / City */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center gap-1">
                  <MapPin size={12} className="text-emerald-700" />
                  <span>{isCD ? 'Buyer Area / City *' : 'Delivery Hub Location *'}</span>
                </label>
                <input
                  type="text"
                  list="whitelisted-hubs"
                  value={orderPersonPlace}
                  onChange={(e) => setOrderPersonPlace(e.target.value)}
                  placeholder={isCD ? "e.g. Warangal, Hanamkonda, Hyderabad" : "Select one of 8 Whitelisted Hubs (e.g. Warangal)"}
                  className="w-full h-10 px-3 border border-gray-300 rounded-xl text-xs font-semibold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none shadow-2xs"
                  required
                />
                <datalist id="whitelisted-hubs">
                  <option value="Chennai" />
                  <option value="Madurai" />
                  <option value="Varanasi" />
                  <option value="Siliguri" />
                  <option value="Bengaluru" />
                  <option value="Hyderabad" />
                  <option value="Warangal" />
                  <option value="Vijayawada" />
                </datalist>
              </div>
            </div>
          </div>

          {/* Section 2: Order Fruit Items */}
          <div className="p-4 bg-white border-2 border-emerald-500/30 rounded-2xl space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-xs text-[#064D2B] uppercase tracking-wider flex items-center gap-2">
                  <ShoppingCart size={15} /> Order Fruit Items ({items.length} {items.length === 1 ? 'Item' : 'Items'})
                </h3>
                <p className="text-[10px] text-gray-500">
                  {isCD
                    ? 'Enter details for fruit item (fruit name, variety, quantity, rate). Click "+ Add Item" for more.'
                    : 'Wholesale procurement items (Whitelisted: Kashmir Apples, Pomegranate, Watermelon, Muskmelon, Banana, Orange, Plum).'}
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={addAppleLayerItems}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-800 border border-red-300 text-xs font-bold rounded-xl shadow-2xs transition cursor-pointer"
                  title="Quick-add Kashmir Apples 4L, 5L, and Roll layer rows"
                >
                  🍎 + Apple Layers (4L/5L/Roll)
                </button>
                <button
                  type="button"
                  onClick={addItemRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#064D2B] hover:bg-[#087A3E] text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
                >
                  <Plus size={14} /> + Add Item
                </button>
              </div>
            </div>

            {/* Datalist for fast fruit suggestions */}
            <datalist id="popular-fruits-list">
              <option value="Kashmir Apples" />
              <option value="Pomegranate" />
              <option value="Watermelon" />
              <option value="Muskmelon" />
              <option value="Banana" />
              <option value="Orange" />
              <option value="Plum" />
              <option value="Shimla Royal Apples" />
              <option value="Kashmir Golden Apples" />
              <option value="Nagpur Oranges" />
              <option value="Bhagwa Pomegranate" />
              <option value="Alphonso Mango" />
              <option value="Banganapalli Mango" />
              <option value="Robusta Banana" />
              <option value="Yelakki Banana" />
              <option value="Anab-e-Shahi Grapes" />
              <option value="Sonaka Seedless Grapes" />
              <option value="Taiwan Red Papaya" />
              <option value="Queen Pineapple" />
              <option value="Dragon Fruit" />
              <option value="Mosambi (Sweet Lime)" />
              <option value="Custard Apple (Sitaphal)" />
              <option value="Watermelon" />
            </datalist>

            {/* Items Table / Responsive Rows */}
            <div className="space-y-2.5">
              {items.map((item, idx) => (
                <div
                  key={item.id}
                  className="p-3 bg-gray-50/80 hover:bg-emerald-50/40 border border-gray-200 rounded-xl transition flex flex-col md:flex-row items-stretch md:items-center gap-2.5"
                >
                  <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[11px] grid place-items-center flex-shrink-0">
                    {idx + 1}
                  </div>

                  {/* Fruit Name */}
                  <div className="flex-1 min-w-[150px]">
                    <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                      Fruit Name
                    </label>
                    <input
                      type="text"
                      list="popular-fruits-list"
                      value={item.fruitName}
                      onChange={(e) => handleItemChange(idx, 'fruitName', e.target.value)}
                      placeholder={`Fruit #${idx + 1} (e.g. Apples, Oranges)`}
                      className="w-full h-9 px-2.5 border border-gray-300 rounded-lg text-xs font-semibold text-gray-900 bg-white focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {/* Variety / Grade */}
                  <div className="w-full md:w-32 flex-shrink-0">
                    <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                      Variety / Grade
                    </label>
                    <input
                      type="text"
                      value={item.varietyGrade}
                      onChange={(e) => handleItemChange(idx, 'varietyGrade', e.target.value)}
                      placeholder="Grade A / Box 10kg"
                      className="w-full h-9 px-2 border border-gray-300 rounded-lg text-xs text-gray-900 bg-white focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {/* Quantity & Unit */}
                  <div className="flex items-center gap-1.5 w-full md:w-36 flex-shrink-0">
                    <div className="flex-1">
                      <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                        Qty
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.quantity}
                        onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                        placeholder="Qty"
                        className="w-full h-9 px-2 border border-gray-300 rounded-lg text-xs font-bold text-gray-900 bg-white text-center focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="w-16">
                      <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                        Unit
                      </label>
                      <select
                        value={item.unit}
                        onChange={(e) => handleItemChange(idx, 'unit', e.target.value)}
                        className="w-full h-9 px-1 border border-gray-300 rounded-lg text-[11px] font-bold text-gray-700 bg-white focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="BOX">BOX</option>
                        <option value="KG">KG</option>
                        <option value="CRATE">CRATE</option>
                        <option value="TON">TON</option>
                        <option value="LOT">LOT</option>
                      </select>
                    </div>
                  </div>

                  {/* Rate Per Unit */}
                  <div className="w-full md:w-28 flex-shrink-0">
                    <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                      Rate (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.ratePerUnit}
                      onChange={(e) => handleItemChange(idx, 'ratePerUnit', e.target.value)}
                      placeholder="Rate ₹"
                      className="w-full h-9 px-2 border border-gray-300 rounded-lg text-xs font-bold text-emerald-900 bg-white text-right focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {/* Item Line Total */}
                  <div className="w-full md:w-28 flex-shrink-0 text-right">
                    <label className="block text-[10px] font-bold text-gray-600 mb-0.5 md:hidden">
                      Total
                    </label>
                    <div className="h-9 px-2 bg-emerald-100/60 rounded-lg flex items-center justify-end font-black text-xs text-emerald-950 border border-emerald-200">
                      ₹{item.lineTotal.toLocaleString('en-IN')}
                    </div>
                  </div>

                  {/* Delete button */}
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeItemRow(idx)}
                      className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition self-end md:self-auto"
                      title="Remove Item"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={addItemRow}
                className="text-xs font-bold text-[#064D2B] hover:text-[#087A3E] flex items-center gap-1"
              >
                <Plus size={14} /> + Add Another Item (Item #{items.length + 1})
              </button>
              <span className="text-xs font-bold text-gray-600">
                Items Total:{' '}
                <strong className="text-sm font-black text-emerald-900">
                  ₹{items.reduce((s, it) => s + it.lineTotal, 0).toLocaleString('en-IN')}
                </strong>
              </span>
            </div>
          </div>

          {/* Section 3: Financial Settlement Breakdown */}
          <div className="p-4 bg-emerald-50/80 border-2 border-emerald-400/50 rounded-2xl space-y-3">
            <h3 className="font-extrabold text-xs text-[#064D2B] uppercase tracking-wider flex items-center gap-2">
              <DollarSign size={15} /> Financial Settlement Breakdown
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Total CD / PO Value */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center justify-between">
                  <span>{isCD ? 'Total CD Value (₹) *' : 'Total PO Value (₹) *'}</span>
                  <span className="text-[10px] text-emerald-800 font-bold">Total Order</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={totalAmount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTotalAmount(val);
                    setManualTotalOverride(true);
                    if (!isCD) {
                      const curTot = Number(val) || 0;
                      if (curTot > 0) {
                        const adv = Math.round(curTot * 0.70);
                        setAdvanceAmount(String(adv));
                        setPendingAmount(String(curTot - adv));
                      } else {
                        setAdvanceAmount('0');
                        setPendingAmount('0');
                      }
                    } else {
                      setPendingAmount('');
                    }
                  }}
                  placeholder="0.00"
                  className="w-full h-11 px-3 border-2 border-emerald-500 rounded-xl text-base font-black text-emerald-950 bg-white focus:border-emerald-700 focus:outline-none shadow-xs"
                  required
                />
                <span className="text-[10px] text-gray-500 mt-1 block font-semibold">
                  {currentTotal > 0 ? `₹${currentTotal.toLocaleString('en-IN')}` : 'Enter total or auto-calculated from items'}
                </span>
              </div>

              {/* Payed Amount Upfront / 70% Auto Advance */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center justify-between">
                  <span>{isCD ? 'Payed Amount (₹)' : 'Advance Amount (₹) (70% Auto)'}</span>
                  <span className="text-[10px] text-emerald-700 font-bold">{isCD ? 'Paid upfront' : '70% Auto-Advance'}</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={advanceAmount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAdvanceAmount(val);
                    const curTot = Number(totalAmount) || currentTotal;
                    const advNum = Number(val) || 0;
                    setPendingAmount(String(Math.max(0, curTot - advNum)));
                  }}
                  placeholder="0.00"
                  className="w-full h-11 px-3 border border-emerald-400 rounded-xl text-sm font-bold text-emerald-900 bg-white focus:border-emerald-600 focus:outline-none shadow-xs"
                />
                <span className="text-[10px] text-gray-500 mt-1 block">
                  {currentAdvance > 0
                    ? `₹${currentAdvance.toLocaleString('en-IN')} ${!isCD ? '(70% Auto-calculated)' : 'collected today'}`
                    : '₹0 (No upfront payment)'}
                </span>
                {!isCD && currentTotal > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const adv = Math.round(currentTotal * 0.70);
                      setAdvanceAmount(String(adv));
                      setPendingAmount(String(currentTotal - adv));
                    }}
                    className="mt-1.5 px-2.5 py-1 bg-emerald-100 hover:bg-emerald-200 text-[#064D2B] rounded-lg text-[10px] font-black transition cursor-pointer flex items-center gap-1"
                  >
                    <Sparkles size={11} /> Apply 70% Vendor Advance (₹{Math.round(currentTotal * 0.70).toLocaleString('en-IN')})
                  </button>
                )}
              </div>

              {/* Pending Due Balance */}
              <div>
                <label className="block text-gray-700 font-bold mb-1 flex items-center justify-between">
                  <span>Pending Due Balance (₹)</span>
                  <span className="text-[10px] text-rose-700 font-bold">{isCD ? '1-Day Window' : 'Balance on Delivery'}</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={pendingAmount !== '' ? pendingAmount : Math.max(0, currentTotal - currentAdvance)}
                  onChange={(e) => setPendingAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-11 px-3 border-2 border-rose-400 rounded-xl text-sm font-black text-rose-900 bg-white focus:border-rose-600 focus:outline-none shadow-xs"
                />
                <span className="text-[10px] text-rose-800 font-bold mt-1 block">
                  ₹{computedPending.toLocaleString('en-IN')} pending · {isCD ? '1-day grace period' : 'Balance settled on mandi delivery'}
                </span>
              </div>
            </div>

            {/* Live Commission Breakdown for Vendor-Created POs (Admin View Only) */}
            {!isCD && user?.role !== 'VENDOR' && (
              Boolean(selectedVendorId) ? (
                <div className="mt-3.5 p-4 rounded-2xl border-2 border-emerald-300 bg-gradient-to-r from-emerald-50 via-teal-50/40 to-white shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-emerald-200 pb-2 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Building2 size={16} className="text-[#087A3E]" />
                      <strong className="text-xs font-black uppercase tracking-wider text-emerald-950 font-['Manrope']">
                        Vendor Mandi Commission Breakdown (5% SAFAL + 1% APMC)
                      </strong>
                    </div>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                      6% Total Mandi Commission
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-white border border-gray-200">
                      <span className="text-[10px] text-gray-500 font-bold block">PO Base Amount</span>
                      <strong className="text-sm font-black text-gray-900 font-mono block mt-0.5">
                        ₹{currentTotal.toLocaleString('en-IN')}
                      </strong>
                    </div>

                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                      <span className="text-[10px] text-amber-800 font-bold block">SAFAL 5% Share</span>
                      <strong className="text-sm font-black text-amber-900 font-mono block mt-0.5">
                        -₹{Math.round(currentTotal * 0.05).toLocaleString('en-IN')}
                      </strong>
                    </div>

                    <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                      <span className="text-[10px] text-blue-800 font-bold block">APMC 1% Mandi Cess</span>
                      <strong className="text-sm font-black text-blue-900 font-mono block mt-0.5">
                        -₹{Math.round(currentTotal * 0.01).toLocaleString('en-IN')}
                      </strong>
                    </div>

                    <div className="p-2.5 rounded-xl bg-emerald-100/70 border border-emerald-300">
                      <span className="text-[10px] text-emerald-900 font-bold block">Net Vendor Payable (94%)</span>
                      <strong className="text-sm font-black text-[#064D2B] font-mono block mt-0.5">
                        ₹{Math.max(0, currentTotal - Math.round(currentTotal * 0.06)).toLocaleString('en-IN')}
                      </strong>
                    </div>
                  </div>

                  <p className="text-[11px] text-gray-600 leading-relaxed bg-white/70 p-2 rounded-xl border border-gray-200">
                    ℹ️ <strong>Mandi Commission Policy:</strong> 5% SAFAL platform commission and 1% APMC mandi market cess (Total 6%) are automatically calculated and deducted from the gross consignment value upon final sales realization. Commission percentages are fixed by Safal Administration and cannot be edited.
                  </p>
                </div>
              ) : (
                <div className="mt-3.5 p-3 rounded-2xl border border-gray-200 bg-gray-50 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-emerald-700" />
                    <span className="text-gray-700 font-medium">
                      Admin Direct Procurement: <strong>0% Commission Applied</strong> (SAFAL ₹0, APMC ₹0). Net payable equals full base amount.
                    </span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                    Admin Exempt
                  </span>
                </div>
              )
            )}

            {/* Customer Due Payment Proof (Strictly Mandatory for CD) */}
            {isCD && (
              <div className="mt-4 pt-3.5 border-t border-emerald-200">
                <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
                  <div className="flex items-center gap-1.5">
                    <Receipt size={16} className="text-[#064D2B]" />
                    <span className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                      Payment Proof Document <span className="text-red-500">*</span>
                    </span>
                    <span className="text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-md">
                      * Mandatory
                    </span>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
                    Admin &amp; Accountant Verified
                  </span>
                </div>

                <p className="text-[11px] text-gray-500 mb-2.5">
                  Select payment mode and attach PhonePe screenshot, cash receipt bill, or bank transfer slip.
                </p>

                {/* Mode Selector Tabs (No emojis, sleek enterprise style) */}
                <div className="grid grid-cols-3 gap-2 mb-3">
                  <button
                    type="button"
                    onClick={() => setPaymentProofMode('PHONEPE')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border ${
                      paymentProofMode === 'PHONEPE'
                        ? 'bg-[#064D2B] text-white border-[#064D2B] shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <Smartphone size={14} />
                    <span className="truncate">PhonePe / UPI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentProofMode('CASH')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border ${
                      paymentProofMode === 'CASH'
                        ? 'bg-[#064D2B] text-white border-[#064D2B] shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <Receipt size={14} />
                    <span className="truncate">Cash Bill / Slip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentProofMode('BANK')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border ${
                      paymentProofMode === 'BANK'
                        ? 'bg-[#064D2B] text-white border-[#064D2B] shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <Building2 size={14} />
                    <span className="truncate">Bank Transfer</span>
                  </button>
                </div>

                {/* Upload & Camera Buttons or Preview */}
                {!cdProofFile && !cdProofPreview ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* File Picker / Screenshot */}
                    <label className="flex items-center justify-center gap-2 px-3 py-2.5 border border-dashed border-gray-400 hover:border-emerald-700 rounded-xl bg-gray-50/70 hover:bg-emerald-50/40 text-gray-800 cursor-pointer transition text-xs font-bold shadow-2xs">
                      <Upload size={15} className="text-[#064D2B] shrink-0" />
                      <span className="truncate">
                        Upload {paymentProofMode === 'PHONEPE' ? 'PhonePe Screenshot' : paymentProofMode === 'CASH' ? 'Cash Bill Photo' : 'Bank Slip'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={handleProofFileSelect}
                        disabled={isProcessingImage}
                      />
                    </label>

                    {/* Live Camera */}
                    <label className="flex items-center justify-center gap-2 px-3 py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl cursor-pointer transition text-xs font-bold shadow-xs active:scale-98">
                      <Camera size={15} className="shrink-0" />
                      <span>Take Photo (Camera)</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={handleProofFileSelect}
                        disabled={isProcessingImage}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 p-2.5 bg-emerald-50/50 border border-emerald-300 rounded-xl shadow-xs">
                    {cdProofPreview ? (
                      <div
                        className="relative w-14 h-14 rounded-lg overflow-hidden border border-emerald-300 shrink-0 cursor-pointer group"
                        onClick={() => setShowFullProofPreview(true)}
                        title="Click to view full photo"
                      >
                        <img
                          src={cdProofPreview}
                          alt="Proof preview"
                          className="w-full h-full object-cover group-hover:scale-105 transition"
                        />
                        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-[9px] font-bold transition">
                          View
                        </div>
                      </div>
                    ) : (
                      <div className="w-14 h-14 rounded-lg bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-800 font-bold text-xs shrink-0">
                        PDF
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-gray-900">
                        <CheckCircle2 size={14} className="text-emerald-700 shrink-0" />
                        <span className="truncate">{cdProofFile?.name || 'Payment Proof Attached'}</span>
                      </div>
                      <p className="text-[11px] text-emerald-800 font-semibold mt-0.5">
                        {paymentProofMode === 'PHONEPE'
                          ? 'PhonePe / UPI Screenshot Attached'
                          : paymentProofMode === 'CASH'
                          ? 'Cash Bill Receipt Photo Attached'
                          : 'Bank Transfer Slip Attached'}
                      </p>
                      {cdProofFile && (
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                            <Sparkles size={11} className="text-emerald-700" />
                            {cdProofOriginalSize && cdProofOriginalSize > cdProofFile.size ? (
                              <span>
                                Decreased from {(cdProofOriginalSize / (1024 * 1024) >= 1 ? (cdProofOriginalSize / (1024 * 1024)).toFixed(1) + ' MB' : (cdProofOriginalSize / 1024).toFixed(0) + ' KB')} ➔ {(cdProofFile.size / 1024).toFixed(0)} KB (Acceptable Size)
                              </span>
                            ) : (
                              <span>Size: {(cdProofFile.size / 1024).toFixed(0)} KB (Acceptable Size)</span>
                            )}
                          </span>
                          <span className="text-[10px] text-emerald-700 font-bold">✓ Ready to Submit</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {cdProofPreview && (
                        <button
                          type="button"
                          onClick={() => setShowFullProofPreview(true)}
                          className="p-1.5 text-gray-700 hover:text-emerald-800 hover:bg-white rounded-lg transition cursor-pointer"
                          title="View Proof"
                        >
                          <Eye size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleRemoveProof}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                        title="Remove and re-upload"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                )}

                {isProcessingImage && (
                  <p className="text-xs text-emerald-800 font-semibold mt-2 animate-pulse flex items-center gap-1">
                    <Sparkles size={13} /> Processing &amp; optimizing image...
                  </p>
                )}

                {!cdProofFile && (
                  <div className="mt-2.5 p-2 bg-amber-50/80 border border-amber-200 rounded-lg flex items-start gap-2 text-amber-900 text-xs">
                    <AlertCircle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>Payment Proof is Mandatory:</strong> Please upload PhonePe screenshot, Cash bill receipt, or Bank transfer slip before submitting.
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 4: Notes / Remarks */}
          <div>
            <label className="block text-gray-700 font-bold mb-1">
              {isCD ? 'Customer Due Notes / Remarks' : 'Procurement Instructions'}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isCD
                  ? 'e.g. Retailer promises settlement by tomorrow evening; shop located near main chowrasta.'
                  : 'Quality guidelines or delivery details.'
              }
              className="w-full p-2.5 border border-gray-300 rounded-xl text-xs focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Modal Actions */}
        <div className="modal-actions pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5 flex-shrink-0">
          <button
            type="button"
            className="secondary-button"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="secondary-button !border-emerald-700 !text-emerald-800 hover:!bg-emerald-50"
            onClick={() => handleSubmit(false)}
            disabled={isSubmitting}
          >
            Save Draft
          </button>
          <button
            type="button"
            className="primary-button !py-2.5 !px-6"
            onClick={() => handleSubmit(true)}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Submitting CD...' : isCD ? 'Create & Submit CD' : 'Submit for Approval'} <ArrowRight size={15} />
          </button>
        </div>
      </div>

      {/* Fullscreen Proof Preview Modal */}
      {showFullProofPreview && cdProofPreview && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setShowFullProofPreview(false)}
        >
          <div
            className="max-w-2xl w-full bg-white rounded-2xl p-4 flex flex-col items-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between pb-2 border-b border-gray-200">
              <h4 className="font-bold text-gray-900 text-sm">
                {paymentProofMode === 'PHONEPE'
                  ? 'PhonePe / UPI Screenshot'
                  : paymentProofMode === 'CASH'
                  ? 'Cash Bill Slip Receipt'
                  : 'Bank Transfer Slip'}{' '}
                Preview
              </h4>
              <button
                type="button"
                onClick={() => setShowFullProofPreview(false)}
                className="p-1.5 text-gray-500 hover:text-gray-800 rounded-lg hover:bg-gray-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="py-3 max-h-[70vh] overflow-auto flex items-center justify-center w-full">
              <img
                src={cdProofPreview}
                alt="Full Proof"
                className="max-h-[65vh] max-w-full rounded-lg shadow-sm object-contain"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowFullProofPreview(false)}
              className="w-full py-2 bg-gray-900 hover:bg-gray-800 text-white font-bold rounded-xl text-xs cursor-pointer transition"
            >
              Close Preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
