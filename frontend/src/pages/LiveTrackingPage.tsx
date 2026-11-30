import React, { useState, useEffect, useRef } from 'react';
import {
  Truck,
  MapPin,
  Navigation,
  Compass,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Phone,
  Gauge,
  Battery,
  Search,
  Filter,
  RefreshCw,
  Plus,
  Share2,
  Copy,
  ExternalLink,
  ShieldAlert,
  Camera,
  FileText,
  X,
  Layers,
  ChevronRight,
  Eye,
  Check,
} from 'lucide-react';
import { api } from '../services/api';
import { MapboxTruckMap, TripMapItem } from '../components/tracking/MapboxTruckMap';
import { useAuth } from '../context/AuthContext';

interface LiveTrackingPageProps {
  onNotify: (msg: string) => void;
  onNavigate?: (page: string) => void;
}

export const LiveTrackingPage: React.FC<LiveTrackingPageProps> = ({ onNotify, onNavigate }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [trips, setTrips] = useState<TripMapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Drawer & Modal States
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [drawerTrip, setDrawerTrip] = useState<any | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  // New Trip Form State
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [selectedPOId, setSelectedPOId] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [originName, setOriginName] = useState('Shopian Apple Orchard');
  const [originAddress, setOriginAddress] = useState('Shopian, Kashmir');
  const [originLat, setOriginLat] = useState<number>(33.7161);
  const [originLng, setOriginLng] = useState<number>(74.8329);
  const [destName, setDestName] = useState('Warangal Regional Hub');
  const [destAddress, setDestAddress] = useState('SAFAL Cold-Chain Logistics Hub, Warangal');
  const [destLat, setDestLat] = useState<number>(17.9689);
  const [destLng, setDestLng] = useState<number>(79.5941);
  const [cargoSummary, setCargoSummary] = useState('Kashmir Apples (Grade 4L & 5L)');
  const [totalBoxes, setTotalBoxes] = useState('1012');
  const [targetMinTemp, setTargetMinTemp] = useState('0');
  const [targetMaxTemp, setTargetMaxTemp] = useState('8');
  const [submittingTrip, setSubmittingTrip] = useState(false);
  const [previewDistanceKm, setPreviewDistanceKm] = useState<number | null>(null);
  const [previewDurationMin, setPreviewDurationMin] = useState<number | null>(null);

  // Geocoding search states
  const [originSearchOpen, setOriginSearchOpen] = useState(false);
  const [destSearchOpen, setDestSearchOpen] = useState(false);
  const [geoResults, setGeoResults] = useState<any[]>([]);
  const [geoSearching, setGeoSearching] = useState(false);

  // 1. Load active trips
  const loadTrips = async () => {
    try {
      const data = await api.getActiveTruckTrips();
      if (Array.isArray(data)) {
        setTrips(data);
        // If drawer is open, keep drawer synced
        if (selectedTripId) {
          const updated = data.find((t) => t.id === selectedTripId);
          if (updated) {
            setDrawerTrip((prev: any) => ({ ...prev, ...updated }));
          }
        }
      }
    } catch (err: any) {
      console.warn('loadTrips error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTrips();
    const interval = setInterval(loadTrips, 5000); // 5-second polling fallback
    return () => clearInterval(interval);
  }, [selectedTripId]);

  // Load Purchase Orders for Assignment
  useEffect(() => {
    if (isAdmin) {
      api.getPurchaseOrders().then((res: any) => {
        const list = Array.isArray(res) ? res : res?.orders || [];
        setPurchaseOrders(list);
      }).catch(() => {});
    }
  }, [isAdmin]);

  // Listen to realtime GPS sync events
  useEffect(() => {
    const handleSync = (e: any) => {
      const detail = e.detail;
      if (
        detail?.type === 'TRUCK_GPS_UPDATE' ||
        detail?.type === 'TRUCK_STATUS_UPDATE' ||
        detail?.type === 'TRUCK_TRIP_CREATED' ||
        detail?.type === 'DELIVERY_PROOF_SUBMITTED'
      ) {
        loadTrips();
        if (selectedTripId && detail.entityId === selectedTripId) {
          loadTripDrawer(selectedTripId);
        }
      }
    };

    window.addEventListener('safal_live_sync', handleSync);
    return () => window.removeEventListener('safal_live_sync', handleSync);
  }, [selectedTripId]);

  // Load Full Trip Details for Drawer
  const loadTripDrawer = async (id: string) => {
    try {
      setDrawerLoading(true);
      setSelectedTripId(id);
      const res = await api.getTruckTripById(id);
      setDrawerTrip(res);
    } catch (err: any) {
      onNotify('Could not load trip details: ' + err.message);
    } finally {
      setDrawerLoading(false);
    }
  };

  // Handle PO Selection in Create Modal
  const handleSelectPO = (poId: string) => {
    setSelectedPOId(poId);
    const po = purchaseOrders.find((p) => p.id === poId);
    if (po) {
      if (po.dispatchVehicleNumber) setVehicleNumber(po.dispatchVehicleNumber);
      if (po.driverPhone) setDriverPhone(po.driverPhone);
      if (po.orderPersonPlace) {
        setOriginName(`${po.orderPersonPlace} Fruit Mandi`);
        setOriginAddress(`${po.orderPersonPlace}`);
      }
      const boxes = po.items?.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0) || 0;
      if (boxes > 0) setTotalBoxes(String(boxes));
      const itemsDesc = po.items?.map((it: any) => it.itemDescription || it.fruitType).filter(Boolean).join(', ');
      if (itemsDesc) setCargoSummary(itemsDesc);
    }
  };

  // Calculate Route Preview
  const handleCalculateRoutePreview = async () => {
    try {
      const res = await api.calculateTrackingRoute({
        originLat,
        originLng,
        destLat,
        destLng,
      });
      if (res && res.distanceKm) {
        setPreviewDistanceKm(res.distanceKm);
        setPreviewDurationMin(res.durationMin);
      }
    } catch (err) {
      console.warn('Route preview failed:', err);
    }
  };

  useEffect(() => {
    if (showAssignModal) {
      handleCalculateRoutePreview();
    }
  }, [originLat, originLng, destLat, destLng, showAssignModal]);

  // Handle Location Search
  const handleSearchLocations = async (query: string) => {
    if (!query || query.length < 2) return;
    try {
      setGeoSearching(true);
      const results = await api.searchTrackingLocations(query);
      setGeoResults(results || []);
    } catch (err) {
      console.warn('Geocoding search failed:', err);
    } finally {
      setGeoSearching(false);
    }
  };

  // Submit Create Trip
  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleNumber.trim() || !driverName.trim() || !driverPhone.trim()) {
      alert('Please fill in vehicle number, driver name, and driver phone.');
      return;
    }

    try {
      setSubmittingTrip(true);
      const res = await api.createTruckTrip({
        purchaseOrderId: selectedPOId || undefined,
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        originName,
        originAddress,
        originLat,
        originLng,
        destName,
        destAddress,
        destLat,
        destLng,
        cargoSummary,
        totalBoxes: totalBoxes ? parseInt(totalBoxes, 10) : undefined,
        targetMinTemp: parseFloat(targetMinTemp),
        targetMaxTemp: parseFloat(targetMaxTemp),
      });

      if (res && res.trip) {
        onNotify(`Trip ${res.trip.tripNumber} dispatched! Driver link generated.`);
        setShowAssignModal(false);
        await loadTrips();
        loadTripDrawer(res.trip.id);
      }
    } catch (err: any) {
      alert('Error creating trip: ' + err.message);
    } finally {
      setSubmittingTrip(false);
    }
  };

  // Copy Driver Link
  const handleCopyLink = (token: string) => {
    const fullUrl = `${window.location.origin}/track/${token}`;
    navigator.clipboard.writeText(fullUrl);
    setCopiedToken(true);
    onNotify('Driver tracking link copied to clipboard!');
    setTimeout(() => setCopiedToken(false), 2500);
  };

  // Share via WhatsApp
  const handleShareWhatsApp = (token: string, phone: string, veh: string, tripNum: string) => {
    const fullUrl = `${window.location.origin}/track/${token}`;
    const text = encodeURIComponent(
      `*SAFAL EXPORTS & IMPORTS PVT LTD*\n` +
      `Consignment Trip: ${tripNum}\n` +
      `Vehicle: ${veh}\n\n` +
      `Dear Driver, please tap this link on your phone to open your live trip and share GPS location:\n` +
      `${fullUrl}\n\n` +
      `SAFAL Highway Logistics Control: +91 7780904070`
    );
    const cleanPhone = phone.replace(/[^0-9]/g, '');
    const targetPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    window.open(`https://wa.me/${targetPhone}?text=${text}`, '_blank');
  };

  // Revoke Driver Token
  const handleRevokeToken = async (tripId: string) => {
    if (!window.confirm('Are you sure you want to revoke the temporary driver tracking link?')) return;
    try {
      await api.revokeTruckTripToken(tripId);
      onNotify('Driver tracking link revoked successfully.');
      loadTripDrawer(tripId);
      loadTrips();
    } catch (err: any) {
      alert('Error revoking token: ' + err.message);
    }
  };

  // Regenerate Driver Token
  const handleRegenerateToken = async (tripId: string) => {
    try {
      const res = await api.regenerateTruckTripToken(tripId);
      onNotify('New driver tracking link generated!');
      loadTripDrawer(tripId);
      loadTrips();
    } catch (err: any) {
      alert('Error regenerating token: ' + err.message);
    }
  };

  // Verify Delivery Proof
  const handleVerifyDelivery = async (tripId: string, proofId?: string) => {
    try {
      await api.verifyTruckTripDelivery(tripId, proofId);
      onNotify('Consignment delivery proof verified and completed!');
      loadTripDrawer(tripId);
      loadTrips();
    } catch (err: any) {
      alert('Error verifying delivery: ' + err.message);
    }
  };

  // Filtered trips
  const filteredTrips = trips.filter((t) => {
    const matchesSearch =
      t.vehicleNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.driverName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.tripNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.destName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.originName.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'IN_TRANSIT') return t.status === 'IN_TRANSIT';
    if (statusFilter === 'LOADING') return t.status === 'LOADING' || t.status === 'ASSIGNED';
    if (statusFilter === 'DELAYED') return t.condition === 'DELAYED_GPS' || t.status === 'DELAYED' || t.status === 'BREAKDOWN';
    if (statusFilter === 'ARRIVED') return t.status === 'ARRIVED';
    if (statusFilter === 'COMPLETED') return t.status === 'COMPLETED';
    return true;
  });

  // KPI calculations
  const totalActive = trips.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED').length;
  const inTransitCount = trips.filter((t) => t.status === 'IN_TRANSIT').length;
  const delayedCount = trips.filter((t) => t.condition === 'DELAYED_GPS' || t.status === 'DELAYED' || t.status === 'BREAKDOWN').length;
  const arrivedCount = trips.filter((t) => t.status === 'ARRIVED').length;
  const completedToday = trips.filter((t) => t.status === 'COMPLETED').length;

  return (
    <div className="flex flex-col gap-4 font-['Manrope'] pb-12">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-[#064D2B] via-emerald-900 to-[#0A2619] text-white p-4 sm:p-5 rounded-2xl shadow-xl border border-emerald-500/30">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
            <span className="text-[11px] font-black uppercase tracking-widest text-emerald-300">
              SAFAL SATELLITE FLEET RADAR
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white mt-1 flex items-center gap-2">
            <Truck className="text-emerald-400" size={26} />
            Live Truck Tracking &amp; Driver Management
          </h1>
          <p className="text-xs text-emerald-200/90 mt-0.5">
            Real-time GPS telemetry, reefer cold-chain monitoring, Mapbox highway routes, and temporary driver links.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center">
          <button
            type="button"
            onClick={loadTrips}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs inline-flex items-center gap-1.5 backdrop-blur-md border border-white/20 transition cursor-pointer active:scale-95"
            title="Refresh GPS telemetry"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAssignModal(true)}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 text-gray-950 font-black text-xs inline-flex items-center gap-1.5 shadow-lg transition cursor-pointer active:scale-95"
            >
              <Plus size={16} strokeWidth={2.5} /> Assign &amp; Dispatch Truck
            </button>
          )}
        </div>
      </div>

      {/* KPI Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-2xl bg-white border border-emerald-100 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-gray-600">
            <span>Active Fleets</span>
            <Truck size={16} className="text-emerald-700" />
          </div>
          <div className="text-2xl font-black text-[#064D2B] mt-2 font-mono">{totalActive}</div>
          <div className="text-[10px] text-gray-400 font-bold uppercase mt-1">Dispatched Consignments</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-emerald-100 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-gray-600">
            <span>In Highway Transit</span>
            <Navigation size={16} className="text-teal-600" />
          </div>
          <div className="text-2xl font-black text-teal-800 mt-2 font-mono">{inTransitCount}</div>
          <div className="text-[10px] text-teal-600 font-bold uppercase mt-1">Live GPS Sharing</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-amber-100 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-amber-900">
            <span>Delayed / Alerts</span>
            <AlertTriangle size={16} className="text-amber-600" />
          </div>
          <div className="text-2xl font-black text-amber-700 mt-2 font-mono">{delayedCount}</div>
          <div className="text-[10px] text-amber-600 font-bold uppercase mt-1">Traffic / Paused Breaks</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-blue-100 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-blue-900">
            <span>Arrived at Hub</span>
            <MapPin size={16} className="text-blue-600" />
          </div>
          <div className="text-2xl font-black text-blue-800 mt-2 font-mono">{arrivedCount}</div>
          <div className="text-[10px] text-blue-600 font-bold uppercase mt-1">Unloading at Bay</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-gray-100 shadow-xs flex flex-col justify-between col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs font-bold text-gray-600">
            <span>Completed Today</span>
            <CheckCircle2 size={16} className="text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-gray-900 mt-2 font-mono">{completedToday}</div>
          <div className="text-[10px] text-emerald-700 font-bold uppercase mt-1">Verified Weighments</div>
        </div>
      </div>

      {/* Main Map & Fleet Control Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Interactive Mapbox Map (8 cols) */}
        <div className="lg:col-span-8 flex flex-col gap-3">
          <MapboxTruckMap
            trips={trips}
            selectedTripId={selectedTripId}
            onSelectTrip={(id) => loadTripDrawer(id)}
            height="580px"
            showAllFleet={true}
          />
        </div>

        {/* Right Column: Active Trucks Directory & Filters (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-gray-200/90 shadow-md p-4 flex flex-col gap-3 h-[580px]">
          {/* Search & Filter Header */}
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-gray-900 uppercase tracking-wide flex items-center gap-1.5">
              <Truck size={17} className="text-emerald-700" /> Dispatched Fleet ({filteredTrips.length})
            </h2>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search truck, driver, hub..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs focus:bg-white focus:border-emerald-600 outline-none transition"
            />
          </div>

          {/* Status Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[11px] font-bold">
            {['ALL', 'IN_TRANSIT', 'LOADING', 'DELAYED', 'ARRIVED'].map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-2.5 py-1 rounded-lg shrink-0 transition cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[#064D2B] text-white shadow-xs'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {tab === 'ALL' ? 'All' : tab.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          {/* Truck Cards Scrollable List */}
          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            {filteredTrips.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-xs">
                No active truck consignments match the selected filter.
              </div>
            ) : (
              filteredTrips.map((t) => {
                const isSelected = t.id === selectedTripId;
                return (
                  <div
                    key={t.id}
                    onClick={() => loadTripDrawer(t.id)}
                    className={`p-3 rounded-xl border transition cursor-pointer flex flex-col gap-2 ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-50/60 ring-2 ring-emerald-400/30 shadow-sm'
                        : 'border-gray-200 hover:border-emerald-300 hover:bg-gray-50/80 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#064D2B] text-emerald-200 flex items-center justify-center shrink-0">
                          <Truck size={16} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-black text-gray-900 truncate font-mono">
                            {t.vehicleNumber}
                          </div>
                          <div className="text-[10px] text-gray-500 truncate font-semibold">
                            {t.tripNumber} • {t.driverName}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider shrink-0 ${
                          t.status === 'IN_TRANSIT'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : t.status === 'ARRIVED'
                            ? 'bg-blue-100 text-blue-800 border border-blue-300'
                            : t.condition === 'DELAYED_GPS'
                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                            : 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {t.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-gray-600 bg-gray-50/80 px-2 py-1 rounded-lg">
                      <span className="truncate font-semibold">
                        {t.originName} ➔ {t.destName}
                      </span>
                      <span className="font-mono text-emerald-800 font-black shrink-0">
                        {t.remainingKm || 0} km
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-gray-500 pt-0.5 border-t border-gray-100">
                      <span className="flex items-center gap-1">
                        <Gauge size={11} className="text-emerald-700" />
                        {t.currentSpeed || 0} km/h
                      </span>
                      <span className="flex items-center gap-1 font-mono text-emerald-800 font-bold">
                        <MapPin size={11} className="text-emerald-600" />
                        {t.remainingKm !== undefined && t.remainingKm !== null ? `${t.remainingKm} km left` : '--'}
                      </span>
                      <span className="text-emerald-700 font-bold flex items-center gap-0.5">
                        Inspect <ChevronRight size={12} />
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Slide-over Inspection Drawer for Selected Truck */}
      {drawerTrip && (
        <div className="fixed inset-y-0 right-0 w-full sm:w-[480px] bg-white z-50 shadow-2xl border-l border-gray-200 flex flex-col font-['Manrope'] animate-in slide-in-from-right duration-300">
          {/* Drawer Header */}
          <div className="p-4 bg-gradient-to-r from-[#064D2B] to-emerald-900 text-white flex items-center justify-between shrink-0 shadow-md">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-emerald-300">
                <Truck size={22} />
              </div>
              <div>
                <h3 className="text-base font-black text-white font-mono flex items-center gap-1.5">
                  {drawerTrip.vehicleNumber}
                  <span className="text-[10px] px-2 py-0.5 rounded bg-white/20 text-emerald-200">
                    {drawerTrip.tripNumber}
                  </span>
                </h3>
                <p className="text-xs text-emerald-200 truncate">
                  Corridor: {drawerTrip.originName} ➔ {drawerTrip.destName}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setDrawerTrip(null);
                setSelectedTripId(null);
              }}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>

          {/* Drawer Scrollable Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {/* Status & Telemetry Banner */}
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] text-emerald-800 font-bold uppercase">Transit Status</div>
                <div className="text-sm font-black text-emerald-950 uppercase mt-0.5">
                  {drawerTrip.status.replace(/_/g, ' ')}
                </div>
                {drawerTrip.lastPingAt && (
                  <div className="text-[10px] text-gray-500 mt-0.5">
                    Last GPS ping: {new Date(drawerTrip.lastPingAt).toLocaleTimeString()}
                  </div>
                )}
              </div>

              <div className="text-right">
                <div className="text-[10px] text-gray-500 font-bold uppercase">Distance Remaining</div>
                <div className="text-base font-mono font-black text-emerald-800 mt-0.5">
                  {drawerTrip.remainingKm !== undefined && drawerTrip.remainingKm !== null ? `${drawerTrip.remainingKm} km` : '--'}
                </div>
                <div className="text-[9px] text-[#546E7A] font-bold">
                  ETA: ~{drawerTrip.remainingMin ? `${Math.floor(drawerTrip.remainingMin / 60)}h ${drawerTrip.remainingMin % 60}m` : '--'}
                </div>
              </div>
            </div>

            {/* Driver Contact & Temporary Link */}
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs border-b border-gray-200 pb-2">
                <span className="font-bold text-gray-700">Driver Name &amp; Phone:</span>
                <span className="font-black text-gray-900 font-mono flex items-center gap-1">
                  <Phone size={12} className="text-emerald-700" />
                  {drawerTrip.driverName} ({drawerTrip.driverPhone})
                </span>
              </div>

              {/* Temporary Driver Link Box */}
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
                  Temporary Driver Mobile Tracking Link (No login required)
                </label>
                {drawerTrip.trackingTokens?.[0]?.token ? (
                  <div className="flex flex-col gap-2">
                    <div className="p-2 rounded-lg bg-white border border-gray-300 font-mono text-[10px] text-gray-700 break-all select-all flex items-center justify-between">
                      <span>{window.location.origin}/track/{drawerTrip.trackingTokens[0].token}</span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopyLink(drawerTrip.trackingTokens[0].token)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] inline-flex items-center gap-1 shadow-xs cursor-pointer"
                      >
                        {copiedToken ? <Check size={12} /> : <Copy size={12} />}
                        {copiedToken ? 'Copied' : 'Copy Link'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleShareWhatsApp(
                            drawerTrip.trackingTokens[0].token,
                            drawerTrip.driverPhone,
                            drawerTrip.vehicleNumber,
                            drawerTrip.tripNumber
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1EBE5D] text-gray-950 font-black text-[11px] inline-flex items-center gap-1 shadow-xs cursor-pointer"
                      >
                        <Share2 size={12} /> Share WhatsApp
                      </button>

                      <a
                        href={`/track/${drawerTrip.trackingTokens[0].token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-[11px] inline-flex items-center gap-1"
                      >
                        <ExternalLink size={12} /> Open Test
                      </a>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleRegenerateToken(drawerTrip.id)}
                          className="px-2 py-1 text-gray-500 hover:text-gray-900 font-semibold text-[10px] ml-auto underline cursor-pointer"
                        >
                          Regenerate
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-gray-400 text-xs">No active driver tracking link</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleRegenerateToken(drawerTrip.id)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-xs"
                      >
                        Generate Link
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Consignment & PO Details */}
            {drawerTrip.purchaseOrder && (
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5">
                <div className="font-bold text-gray-800 flex items-center justify-between">
                  <span>Linked Purchase Order</span>
                  <span className="font-mono text-emerald-800 font-black">
                    {drawerTrip.purchaseOrder.poNumber}
                  </span>
                </div>
                <div className="text-[11px] text-gray-600">
                  Gross Value: <strong>₹{Number(drawerTrip.purchaseOrder.grandTotal || 0).toLocaleString('en-IN')}</strong>
                </div>
                {drawerTrip.purchaseOrder.vendorProfile && (
                  <div className="text-[11px] text-gray-600">
                    Vendor Partner: <strong>{drawerTrip.purchaseOrder.vendorProfile.businessName}</strong> ({drawerTrip.purchaseOrder.vendorProfile.vendorId})
                  </div>
                )}
              </div>
            )}

            {/* Milestones Log */}
            <div>
              <h4 className="font-bold text-gray-900 uppercase text-[11px] mb-2 flex items-center gap-1">
                <Clock size={13} className="text-emerald-700" /> Milestone Audit Trail
              </h4>
              <div className="space-y-2 border-l-2 border-emerald-300 pl-3 ml-1.5">
                {drawerTrip.milestones?.length === 0 ? (
                  <div className="text-gray-400 text-xs">No milestones recorded yet.</div>
                ) : (
                  drawerTrip.milestones?.map((m: any) => (
                    <div key={m.id} className="relative">
                      <div className="absolute -left-[19px] top-1 w-2.5 h-2.5 rounded-full bg-emerald-600 border border-white"></div>
                      <div className="font-bold text-gray-900">{m.title}</div>
                      <div className="text-[10px] text-gray-500">{m.description}</div>
                      <div className="text-[9px] text-emerald-800 font-mono">
                        {new Date(m.recordedAt).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Delivery Proof & Verification */}
            {drawerTrip.deliveryProofs && drawerTrip.deliveryProofs.length > 0 && (
              <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 space-y-2.5">
                <div className="flex items-center justify-between font-bold text-teal-900">
                  <span className="flex items-center gap-1.5">
                    <Camera size={14} /> Uploaded Delivery Proofs
                  </span>
                  {drawerTrip.deliveryProofs[0].verified ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                      Verified ✓
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                      Pending Verification
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {drawerTrip.deliveryProofs[0].photoUrls?.map((u: string, idx: number) => (
                    <a
                      key={idx}
                      href={u}
                      target="_blank"
                      rel="noreferrer"
                      className="w-16 h-16 rounded-lg overflow-hidden border border-teal-300 shrink-0 block"
                    >
                      <img src={u} alt={`Proof ${idx + 1}`} className="w-full h-full object-cover" />
                    </a>
                  ))}
                  {drawerTrip.deliveryProofs[0].weighmentSlipUrl && (
                    <a
                      href={drawerTrip.deliveryProofs[0].weighmentSlipUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-16 h-16 rounded-lg bg-teal-100 border border-teal-300 shrink-0 flex flex-col items-center justify-center text-teal-800 text-[10px] font-bold p-1 text-center"
                    >
                      <FileText size={16} /> Weighment Slip
                    </a>
                  )}
                </div>

                {isAdmin && !drawerTrip.deliveryProofs[0].verified && (
                  <button
                    type="button"
                    onClick={() => handleVerifyDelivery(drawerTrip.id, drawerTrip.deliveryProofs[0].id)}
                    className="w-full py-2 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold text-xs shadow-xs transition cursor-pointer"
                  >
                    Verify Proof &amp; Mark Consignment Completed
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Assign & Dispatch New Truck */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateTrip}
            className="max-w-2xl w-full bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
          >
            {/* Modal Header */}
            <div className="p-4 bg-gradient-to-r from-[#064D2B] to-emerald-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Truck size={20} className="text-emerald-300" />
                <h3 className="text-base font-black">Assign &amp; Dispatch Truck with Live GPS</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAssignModal(false)}
                className="p-1 rounded-lg hover:bg-white/20 text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Optional PO Link */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  Link Existing Purchase Order (Optional)
                </label>
                <select
                  value={selectedPOId}
                  onChange={(e) => handleSelectPO(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-gray-300 bg-white text-xs outline-none focus:border-emerald-600"
                >
                  <option value="">-- No PO / Independent Dispatch --</option>
                  {purchaseOrders.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.poNumber} • {po.supplier?.name || po.vendorProfile?.businessName || 'Procurement'} (₹
                      {Number(po.grandTotal || 0).toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              </div>

              {/* Vehicle & Driver Details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Vehicle Registration Number *</label>
                  <input
                    type="text"
                    required
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. JK03F5961"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs font-mono font-bold uppercase outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">Driver Full Name *</label>
                  <input
                    type="text"
                    required
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="e.g. Bilal Ahmad"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">Driver Mobile Phone *</label>
                  <input
                    type="tel"
                    required
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    placeholder="e.g. 7780904070"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs font-mono outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              {/* Origin & Destination Configuration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-gray-50 border border-gray-200">
                <div>
                  <label className="block font-bold text-gray-800 mb-1 flex items-center gap-1">
                    <MapPin size={13} className="text-emerald-700" /> Origin Location (Farm / Supplier)
                  </label>
                  <input
                    type="text"
                    value={originName}
                    onChange={(e) => setOriginName(e.target.value)}
                    placeholder="Origin Name (e.g. Shopian Apple Farm)"
                    className="w-full p-2 rounded-lg border border-gray-300 text-xs mb-1.5 outline-none"
                  />
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <input
                      type="number"
                      step="0.0001"
                      value={originLat}
                      onChange={(e) => setOriginLat(parseFloat(e.target.value))}
                      placeholder="Lat"
                      className="p-1.5 rounded-md border border-gray-300 bg-white"
                    />
                    <input
                      type="number"
                      step="0.0001"
                      value={originLng}
                      onChange={(e) => setOriginLng(parseFloat(e.target.value))}
                      placeholder="Lng"
                      className="p-1.5 rounded-md border border-gray-300 bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-gray-800 mb-1 flex items-center gap-1">
                    <MapPin size={13} className="text-amber-700" /> Destination Hub
                  </label>
                  <select
                    value={destName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDestName(val);
                      if (val.includes('Warangal')) {
                        setDestLat(17.9689);
                        setDestLng(79.5941);
                      } else if (val.includes('Chennai')) {
                        setDestLat(13.0827);
                        setDestLng(80.2707);
                      } else if (val.includes('Hyderabad')) {
                        setDestLat(17.3850);
                        setDestLng(78.4867);
                      } else if (val.includes('Bengaluru')) {
                        setDestLat(12.9716);
                        setDestLng(77.5946);
                      }
                    }}
                    className="w-full p-2 rounded-lg border border-gray-300 text-xs mb-1.5 outline-none bg-white font-bold"
                  >
                    <option value="Warangal Regional Hub">Warangal Regional Hub (Telangana)</option>
                    <option value="Chennai Regional Hub">Chennai Regional Hub (Tamil Nadu)</option>
                    <option value="Hyderabad Central Hub">Hyderabad Central Hub (Telangana)</option>
                    <option value="Bengaluru Regional Hub">Bengaluru Regional Hub (Karnataka)</option>
                  </select>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <input
                      type="number"
                      step="0.0001"
                      value={destLat}
                      onChange={(e) => setDestLat(parseFloat(e.target.value))}
                      placeholder="Lat"
                      className="p-1.5 rounded-md border border-gray-300 bg-white"
                    />
                    <input
                      type="number"
                      step="0.0001"
                      value={destLng}
                      onChange={(e) => setDestLng(parseFloat(e.target.value))}
                      placeholder="Lng"
                      className="p-1.5 rounded-md border border-gray-300 bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Route Preview Distance and Duration */}
              {previewDistanceKm !== null && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs text-emerald-950">
                  <span className="font-bold flex items-center gap-1.5">
                    <Navigation size={14} className="text-emerald-700" />
                    Mapbox Highway Road Route Distance:
                  </span>
                  <span className="font-mono font-black text-emerald-800">
                    {previewDistanceKm} km • Est. {Math.floor((previewDurationMin || 0) / 60)}h{' '}
                    {(previewDurationMin || 0) % 60}m
                  </span>
                </div>
              )}

              {/* Cargo Produce & Box Count */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Cargo Produce &amp; Box Count</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={cargoSummary}
                    onChange={(e) => setCargoSummary(e.target.value)}
                    placeholder="e.g. Kashmir Apples Grade 4L"
                    className="p-2 rounded-lg border border-gray-300 text-xs"
                  />
                  <input
                    type="number"
                    value={totalBoxes}
                    onChange={(e) => setTotalBoxes(e.target.value)}
                    placeholder="Boxes count (e.g. 1012)"
                    className="p-2 rounded-lg border border-gray-300 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowAssignModal(false)}
                className="px-4 py-2.5 rounded-xl border border-gray-300 hover:bg-gray-100 text-gray-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingTrip}
                className="px-5 py-2.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-black text-xs shadow-md transition cursor-pointer"
              >
                {submittingTrip ? 'Dispatching & Generating Link...' : 'Dispatch & Generate Driver Link'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
