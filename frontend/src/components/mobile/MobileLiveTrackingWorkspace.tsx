import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gauge,
  MapPin,
  Navigation,
  Package,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { SAFAL_HUB_LOCATIONS, resolveSafalHubLocation } from '../../types';
import { MapboxTruckMap, TripMapItem } from '../tracking/MapboxTruckMap';
import { EmployeeFieldTrackingPanel } from '../tracking/EmployeeFieldTrackingPanel';
import { buildDriverApkUrl, buildDriverTrackingUrl } from '../../utils/trackingLinks';

interface MobileLiveTrackingWorkspaceProps {
  onNotify: (msg: string) => void;
  onOpenFullDesk: () => void;
}

function getPingFreshness(lastPingAt?: string | Date | null) {
  if (!lastPingAt) {
    return { isStale: true, ageLabel: '', fullDateTime: '', shortLabel: 'No GPS' };
  }
  const d = new Date(lastPingAt);
  const diffMs = Math.max(0, Date.now() - d.getTime());
  const mins = Math.floor(diffMs / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  const isStale = diffMs > 5 * 60 * 1000;
  const ageLabel =
    mins < 1
      ? 'Just now'
      : mins < 60
      ? `${mins}m ago`
      : hrs < 24
      ? `${hrs}h ${mins % 60}m ago`
      : `${days}d ${hrs % 24}h ago`;
  return {
    isStale,
    ageLabel,
    fullDateTime: d.toLocaleString([], {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
    shortLabel: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

function getApkMeta(trip: any) {
  if (trip?.apkActiveAt || trip?.gpsSource === 'ANDROID_APK') {
    return {
      state: 'ACTIVE' as const,
      shortLabel: 'APK Active',
      badgeClass: 'bg-emerald-50 text-[#064D2B] border-[#CBE0D1]',
      title: 'SAFAL Driver APK Active',
      subtitle: 'Running native background GPS even with screen locked.',
    };
  }
  if (trip?.apkDownloadedAt) {
    return {
      state: 'DOWNLOADED' as const,
      shortLabel: 'APK Downloaded',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
      title: 'APK Downloaded (Waiting Open)',
      subtitle: 'Waiting for driver to open trip link inside Driver App.',
    };
  }
  return {
    state: 'PENDING' as const,
    shortLabel: 'Browser / No APK',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    title: 'APK Not Installed Yet',
    subtitle: 'Driver is using browser GPS or has not installed the APK.',
  };
}

export const MobileLiveTrackingWorkspace: React.FC<MobileLiveTrackingWorkspaceProps> = ({
  onNotify,
  onOpenFullDesk,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const isStrictAdmin = user?.role === 'ADMIN';
  const isEmployee = user?.role === 'EMPLOYEE' || user?.role === 'SALES_EMPLOYEE';

  const [scope, setScope] = useState<'TRUCKS' | 'EMPLOYEES'>('TRUCKS');
  const [trips, setTrips] = useState<TripMapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [drawerTrip, setDrawerTrip] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [copiedToken, setCopiedToken] = useState(false);

  // PO Shift state inside inspector
  const [showDrawerShift, setShowDrawerShift] = useState(false);
  const [drawerShiftPoId, setDrawerShiftPoId] = useState('');
  const [shiftingTrip, setShiftingTrip] = useState(false);

  // In-app Assign & Dispatch Truck modal state
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [selectedPOId, setSelectedPOId] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [originName, setOriginName] = useState('');
  const [originAddress, setOriginAddress] = useState('');
  const [originLat, setOriginLat] = useState<number | ''>('');
  const [originLng, setOriginLng] = useState<number | ''>('');
  const [destName, setDestName] = useState('');
  const [destAddress, setDestAddress] = useState('');
  const [destLat, setDestLat] = useState<number | ''>('');
  const [destLng, setDestLng] = useState<number | ''>('');
  const [cargoSummary, setCargoSummary] = useState('');
  const [totalBoxes, setTotalBoxes] = useState('');
  const [previewDistanceKm, setPreviewDistanceKm] = useState<number | null>(null);
  const [previewDurationMin, setPreviewDurationMin] = useState<number | null>(null);
  const [submittingTrip, setSubmittingTrip] = useState(false);
  const [coordsValidationError, setCoordsValidationError] = useState('');

  // Mapbox geocoding suggestions inside Assign modal
  const [geoResults, setGeoResults] = useState<any[]>([]);
  const [activeGeoTarget, setActiveGeoTarget] = useState<'origin' | 'dest' | null>(null);
  const [geoSearching, setGeoSearching] = useState(false);

  const loadTrips = useCallback(async () => {
    try {
      const data = await api.getActiveTruckTrips();
      if (Array.isArray(data)) {
        setTrips(data);
        setSelectedTripId((prev) => prev || data[0]?.id || null);
      }
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      api
        .getPurchaseOrders()
        .then((res: any) => {
          const list = Array.isArray(res) ? res : res?.orders || [];
          setPurchaseOrders(list);
        })
        .catch(() => {});
    }
  }, [isAdmin]);

  useEffect(() => {
    loadTrips();
    const iv = setInterval(loadTrips, 5000);
    return () => clearInterval(iv);
  }, [loadTrips]);

  const inspectTrip = useCallback(async (id: string) => {
    setSelectedTripId(id);
    setShowDrawerShift(false);
    setDrawerShiftPoId('');
    try {
      const full = await api.getTruckTripById(id);
      setDrawerTrip(full);
    } catch {
      setDrawerTrip((prev: any) => (prev?.id === id ? prev : trips.find((t) => t.id === id) || null));
    }
  }, [trips]);

  useEffect(() => {
    const syncHandler = (e: any) => {
      const evt = e?.detail;
      if (!evt?.type) return;
      const targetId = evt.metadata?.tripId || evt.entityId;
      if (evt.type === 'TRUCK_GPS_UPDATE' && targetId && evt.metadata) {
        const m = evt.metadata;
        setTrips((prev) =>
          prev.map((t: any) =>
            t.id === targetId
              ? {
                  ...t,
                  currentLat: m.lat ?? t.currentLat,
                  currentLng: m.lng ?? t.currentLng,
                  currentBearing: m.bearing ?? t.currentBearing,
                  currentSpeed: m.speed ?? t.currentSpeed,
                  remainingKm: m.remainingKm ?? t.remainingKm,
                  remainingMin: m.remainingMin ?? t.remainingMin,
                  routeGeometry: m.routeGeometry ?? t.routeGeometry,
                  status: m.status ?? t.status,
                  condition: m.condition ?? t.condition,
                  apkDownloadedAt: m.apkDownloadedAt ?? t.apkDownloadedAt,
                  apkActiveAt: m.apkActiveAt ?? t.apkActiveAt,
                  gpsSource: m.gpsSource ?? t.gpsSource,
                  lastPingAt: m.timestamp ? new Date(m.timestamp).toISOString() : new Date().toISOString(),
                }
              : t
          )
        );
        if (selectedTripId === targetId) {
          setDrawerTrip((prev: any) =>
            prev
              ? {
                  ...prev,
                  currentLat: m.lat ?? prev.currentLat,
                  currentLng: m.lng ?? prev.currentLng,
                  currentSpeed: m.speed ?? prev.currentSpeed,
                  remainingKm: m.remainingKm ?? prev.remainingKm,
                  remainingMin: m.remainingMin ?? prev.remainingMin,
                  routeGeometry: m.routeGeometry ?? prev.routeGeometry,
                  status: m.status ?? prev.status,
                  condition: m.condition ?? prev.condition,
                  apkDownloadedAt: m.apkDownloadedAt ?? prev.apkDownloadedAt,
                  apkActiveAt: m.apkActiveAt ?? prev.apkActiveAt,
                  gpsSource: m.gpsSource ?? prev.gpsSource,
                  lastPingAt: m.timestamp ? new Date(m.timestamp).toISOString() : prev.lastPingAt,
                }
              : prev
          );
        }
      } else if (
        evt.type === 'TRUCK_STATUS_UPDATE' ||
        evt.type === 'TRUCK_TRIP_CREATED' ||
        evt.type === 'TRUCK_TRIP_REMOVED' ||
        evt.type === 'DELIVERY_PROOF_SUBMITTED' ||
        evt.type === 'PO_UPDATED'
      ) {
        loadTrips();
        if (evt.type === 'TRUCK_TRIP_REMOVED' && selectedTripId === targetId) {
          setSelectedTripId(null);
          setDrawerTrip(null);
        } else if (selectedTripId && targetId === selectedTripId) {
          inspectTrip(selectedTripId);
        }
      }
    };
    window.addEventListener('safal_live_sync', syncHandler);
    return () => window.removeEventListener('safal_live_sync', syncHandler);
  }, [loadTrips, selectedTripId, inspectTrip]);

  const handleCalculateRoutePreview = useCallback(async () => {
    if (originLat === '' || originLng === '' || destLat === '' || destLng === '') return;
    const oLat = Number(originLat);
    const oLng = Number(originLng);
    const dLat = Number(destLat);
    const dLng = Number(destLng);
    if (isNaN(oLat) || isNaN(oLng) || isNaN(dLat) || isNaN(dLng)) return;
    if (Math.abs(oLat - dLat) < 0.01 && Math.abs(oLng - dLng) < 0.01) return;
    try {
      const res = await api.calculateTrackingRoute({ originLat: oLat, originLng: oLng, destLat: dLat, destLng: dLng });
      if (res && res.distanceKm) {
        setPreviewDistanceKm(res.distanceKm);
        setPreviewDurationMin(res.durationMin);
      }
    } catch {
      // silent
    }
  }, [originLat, originLng, destLat, destLng]);

  useEffect(() => {
    if (showAssignModal && originLat !== '' && originLng !== '' && destLat !== '' && destLng !== '') {
      handleCalculateRoutePreview();
    }
  }, [showAssignModal, originLat, originLng, destLat, destLng, handleCalculateRoutePreview]);

  const handleSelectPO = async (poId: string) => {
    setSelectedPOId(poId);
    setCoordsValidationError('');
    setPreviewDistanceKm(null);
    setPreviewDurationMin(null);
    if (!poId) {
      setOriginName(''); setOriginAddress(''); setOriginLat(''); setOriginLng('');
      setDestName(''); setDestAddress(''); setDestLat(''); setDestLng('');
      setCargoSummary(''); setTotalBoxes(''); setVehicleNumber(''); setDriverPhone('');
      return;
    }

    const po = purchaseOrders.find((p) => p.id === poId);
    if (po) {
      if (po.dispatchVehicleNumber && po.dispatchVehicleNumber !== '-') setVehicleNumber(po.dispatchVehicleNumber);
      if (po.driverPhone && po.driverPhone !== '-') setDriverPhone(po.driverPhone);

      const boxes = po.items?.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0) || 0;
      if (boxes > 0) setTotalBoxes(String(boxes));
      const itemsDesc = po.items?.map((it: any) => it.fruitName || it.varietyGrade).filter(Boolean).join(', ');
      if (itemsDesc) setCargoSummary(itemsDesc);

      const rawDelivery = String(po.deliveryAddress || '');
      const arrowSplit = rawDelivery.includes('➔') ? rawDelivery.split('➔').pop() || '' : rawDelivery;
      const cleanDest = arrowSplit.replace(/Receiving Desk/gi, '').trim();
      const matchedHub = resolveSafalHubLocation(cleanDest) || resolveSafalHubLocation(rawDelivery);
      if (matchedHub) {
        setDestName(matchedHub.label);
        setDestAddress(`${matchedHub.marketName} • ${matchedHub.address}`);
        setDestLat(matchedHub.lat);
        setDestLng(matchedHub.lng);
      } else if (cleanDest) {
        setDestName(cleanDest);
        setDestAddress(rawDelivery);
        setDestLat('');
        setDestLng('');
        try {
          const destQuery = cleanDest.replace(/Regional Hub|Central Hub|Cold Storage|Hub/gi, '').trim() || cleanDest;
          const destMatches = await api.searchTrackingLocations(destQuery);
          if (destMatches && destMatches.length > 0) {
            setDestLat(destMatches[0].lat);
            setDestLng(destMatches[0].lng);
            setDestAddress(destMatches[0].placeName || rawDelivery);
          }
        } catch {
          // silent
        }
      }

      if (po.orderPersonPlace) {
        const rawOriginText = po.orderPersonPlace.trim();
        setOriginName(rawOriginText);
        setOriginAddress(rawOriginText);
        setOriginLat('');
        setOriginLng('');
        try {
          setGeoSearching(true);
          const results = await api.searchTrackingLocations(rawOriginText);
          if (results && results.length > 0) {
            const best = results[0];
            setOriginLat(best.lat);
            setOriginLng(best.lng);
            setOriginName(best.name || rawOriginText);
            setOriginAddress(best.placeName || rawOriginText);
          }
        } catch {
          // silent
        } finally {
          setGeoSearching(false);
        }
      }
    }
  };

  const handleSearchLocations = async (query: string, target: 'origin' | 'dest') => {
    setActiveGeoTarget(target);
    if (!query || query.trim().length < 2) {
      setGeoResults([]);
      return;
    }
    try {
      setGeoSearching(true);
      const results = await api.searchTrackingLocations(query.trim());
      setGeoResults(results || []);
    } catch {
      // silent
    } finally {
      setGeoSearching(false);
    }
  };

  const handleSelectGeoSuggestion = (item: any) => {
    if (activeGeoTarget === 'origin') {
      setOriginName(item.name || item.placeName);
      setOriginAddress(item.placeName || item.name);
      setOriginLat(item.lat);
      setOriginLng(item.lng);
    } else if (activeGeoTarget === 'dest') {
      setDestName(item.name || item.placeName);
      setDestAddress(item.placeName || item.name);
      setDestLat(item.lat);
      setDestLng(item.lng);
    }
    setActiveGeoTarget(null);
    setGeoResults([]);
    setCoordsValidationError('');
  };

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleNumber.trim() || !driverName.trim() || !driverPhone.trim()) {
      onNotify('Please enter vehicle number, driver name, and driver mobile phone.');
      return;
    }
    if (!destName.trim() || destLat === '' || destLng === '' || isNaN(Number(destLat)) || isNaN(Number(destLng))) {
      setCoordsValidationError('Please select a SAFAL Hub or pick a valid destination from search.');
      return;
    }

    const dLat = Number(destLat);
    const dLng = Number(destLng);
    const hasOriginCoords = originLat !== '' && originLng !== '' && !isNaN(Number(originLat)) && !isNaN(Number(originLng));
    const oLat = hasOriginCoords ? Number(originLat) : undefined;
    const oLng = hasOriginCoords ? Number(originLng) : undefined;

    if (hasOriginCoords && Math.abs(oLat! - dLat) < 0.01 && Math.abs(oLng! - dLng) < 0.01) {
      setCoordsValidationError('Origin and destination appear to be the same location.');
      return;
    }

    try {
      setSubmittingTrip(true);
      const res = await api.createTruckTrip({
        purchaseOrderId: selectedPOId || undefined,
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        originName: originName.trim() || 'Driver Start Point',
        originAddress: originAddress.trim(),
        originLat: oLat,
        originLng: oLng,
        destName: destName.trim(),
        destAddress: destAddress.trim(),
        destLat: dLat,
        destLng: dLng,
        cargoSummary: cargoSummary.trim() || 'Cold-Chain Produce',
        totalBoxes: totalBoxes ? parseInt(totalBoxes, 10) : undefined,
      });

      if (res?.trip) {
        onNotify(`Trip ${res.trip.tripNumber} allotted! Share link with driver to begin tracking.`);
        setShowAssignModal(false);
        setSelectedPOId(''); setVehicleNumber(''); setDriverName(''); setDriverPhone('');
        setOriginName(''); setOriginAddress(''); setOriginLat(''); setOriginLng('');
        setDestName(''); setDestAddress(''); setDestLat(''); setDestLng('');
        setCargoSummary(''); setTotalBoxes(''); setPreviewDistanceKm(null); setPreviewDurationMin(null);
        await loadTrips();
        inspectTrip(res.trip.id);
      }
    } catch (err: any) {
      onNotify(err.message || 'Error creating trip');
    } finally {
      setSubmittingTrip(false);
    }
  };

  const handleCopyDriverLink = (token: string) => {
    navigator.clipboard.writeText(buildDriverTrackingUrl(token));
    setCopiedToken(true);
    onNotify('Driver live tracking link copied');
    setTimeout(() => setCopiedToken(false), 2500);
  };

  const handleShareWhatsApp = (
    token: string,
    phone: string,
    veh: string,
    tripNum: string,
    origin: string = '',
    dest: string = ''
  ) => {
    const fullUrl = buildDriverTrackingUrl(token);
    const apkUrl = buildDriverApkUrl(token);
    const text = encodeURIComponent(
      `SAFAL EXPORT AND IMPORT PVT LTD\n\n` +
        `Trip Assigned: ${tripNum} (${veh})\n` +
        `Route: ${origin || 'Pickup'} -> ${dest || 'Drop Hub'}\n\n` +
        `Open Link -> Install Driver App -> Allow Location "All the time" (No Login Required):\n` +
        `${fullUrl}\n\n` +
        `Direct App APK (if not installed): ${apkUrl}\n\n` +
        `1. Tap Link / Install App\n` +
        `2. Tap "Allow all the time" Location once\n` +
        `3. Tap "START LIVE TRACKING" — works automatically even when screen is off`
    );
    const cleanPhone = (phone || '').replace(/[^0-9]/g, '');
    const targetPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    window.open(`https://wa.me/${targetPhone}?text=${text}`, '_blank');
  };

  const handleRegenerateToken = async (tripId: string) => {
    try {
      await api.regenerateTruckTripToken(tripId);
      onNotify('New driver tracking link generated!');
      inspectTrip(tripId);
      loadTrips();
    } catch (err: any) {
      onNotify(err.message || 'Error regenerating link');
    }
  };

  const handleVerifyDelivery = async (tripId: string, proofId?: string) => {
    try {
      await api.verifyTruckTripDelivery(tripId, proofId);
      onNotify('Consignment delivery proof verified and completed!');
      inspectTrip(tripId);
      loadTrips();
    } catch (err: any) {
      onNotify(err.message || 'Error verifying delivery');
    }
  };

  const handleDeleteTrip = async (trip: { id: string; vehicleNumber?: string }, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!window.confirm(`Remove ${trip.vehicleNumber || 'this truck'} from Live Maps? (ERP orders remain safe)`)) {
      return;
    }
    try {
      setDeletingTripId(trip.id);
      await api.removeTruckTripFromMap(trip.id);
      setTrips((prev) => prev.filter((item) => item.id !== trip.id));
      if (drawerTrip?.id === trip.id) setDrawerTrip(null);
      if (selectedTripId === trip.id) setSelectedTripId(null);
      onNotify(`${trip.vehicleNumber || 'Truck'} removed from Live Maps`);
    } catch (err: any) {
      onNotify(err.message || 'Failed to remove truck');
    } finally {
      setDeletingTripId(null);
    }
  };

  const kpis = useMemo(() => {
    const activeTrips = trips.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED').length;
    const liveMoving = trips.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED' && Boolean(t.lastPingAt)).length;
    const awaitingStart = trips.filter((t) => ['ASSIGNED', 'ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING'].includes(t.status)).length;
    const arrivedCount = trips.filter((t) => t.status === 'ARRIVED').length;
    const completed = trips.filter((t) => t.status === 'COMPLETED').length;
    return { activeTrips, liveMoving, awaitingStart, arrivedCount, completed };
  }, [trips]);

  const filteredTrips = useMemo(() => {
    return trips.filter((t: any) => {
      const q = searchQuery.toLowerCase();
      const matchQ =
        !q ||
        t.vehicleNumber?.toLowerCase().includes(q) ||
        t.driverName?.toLowerCase().includes(q) ||
        t.destName?.toLowerCase().includes(q) ||
        t.originName?.toLowerCase().includes(q) ||
        t.tripNumber?.toLowerCase().includes(q);
      const matchStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'IN_TRANSIT'
          ? t.status === 'IN_TRANSIT'
          : statusFilter === 'LOADING'
          ? ['LOADING', 'ASSIGNED', 'ACCEPTED', 'VEHICLE_CONFIRMED'].includes(t.status)
          : statusFilter === 'DELAYED'
          ? t.condition === 'DELAYED_GPS' || t.status === 'DELAYED' || t.status === 'BREAKDOWN'
          : t.status === statusFilter;
      return matchQ && matchStatus;
    });
  }, [trips, searchQuery, statusFilter]);

  const activeMapTrip: any = useMemo(
    () => trips.find((t) => t.id === selectedTripId) || trips[0] || null,
    [trips, selectedTripId]
  );

  const activeMapPing = activeMapTrip ? getPingFreshness(activeMapTrip.lastPingAt) : null;

  return (
    <div className="space-y-3.5 pb-6">
      {/* 1. Executive White Glass Fleet Header */}
      <section className="safal-glass-hero rounded-[26px] p-4 space-y-3 text-[#12472D]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-ping" />
              <span className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-widest text-[#087A3E]">
                SAFAL · Live GPS Telemetry
              </span>
            </div>
            <h1 className="font-editorial text-[22px] font-bold leading-tight text-[#12472D] mt-0.5">
              Fleet &amp; Delivery Radar
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => loadTrips()}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Refresh GPS"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAssignModal(true)}
                className="px-2.5 h-9 rounded-[13px] bg-[#064D2B] hover:bg-[#087A3E] text-white text-[11px] font-['Manrope'] font-extrabold flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition"
              >
                <Plus size={13} />
                <span>Assign</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenFullDesk}
              className="w-9 h-9 rounded-[13px] bg-white/85 hover:bg-white border border-[#DCE8DF] text-[#064D2B] flex items-center justify-center shadow-2xs cursor-pointer active:scale-95 transition"
              title="Open Wide Desktop Maps"
            >
              <ExternalLink size={13} />
            </button>
          </div>
        </div>

        {/* Scope Switcher (Admin/Accountant: Trucks vs Field Staff) */}
        {isAdmin && (
          <div className="safal-glass-subtile rounded-2xl p-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setScope('TRUCKS')}
              className={`py-1.5 px-2.5 rounded-xl text-[11px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                scope === 'TRUCKS' ? 'bg-[#064D2B] text-white shadow-2xs' : 'bg-transparent text-[#4D6B58]'
              }`}
            >
              <Truck size={13} /> Fleet Trucks
            </button>
            <button
              type="button"
              onClick={() => setScope('EMPLOYEES')}
              className={`py-1.5 px-2.5 rounded-xl text-[11px] font-['Manrope'] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                scope === 'EMPLOYEES' ? 'bg-[#064D2B] text-white shadow-2xs' : 'bg-transparent text-[#4D6B58]'
              }`}
            >
              <Users size={13} /> Field Staff GPS
            </button>
          </div>
        )}

        {scope === 'TRUCKS' && (
          <div className="grid grid-cols-2 gap-2">
            <div className="safal-glass-subtile rounded-2xl px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">Active Trips</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#12472D] tabular-nums">
                  {kpis.activeTrips}
                </div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#064D2B] flex items-center justify-center">
                <Truck size={15} />
              </span>
            </div>

            <div className="safal-glass-subtile rounded-2xl px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#087A3E]">Live Moving</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-[#064D2B] tabular-nums">
                  {kpis.liveMoving}
                </div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-emerald-50 text-[#087A3E] flex items-center justify-center">
                <Navigation size={15} />
              </span>
            </div>

            <div className="safal-glass-subtile rounded-2xl px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-amber-700">Awaiting Start</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-amber-800 tabular-nums">
                  {kpis.awaitingStart}
                </div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <Clock size={15} />
              </span>
            </div>

            <div className="safal-glass-subtile rounded-2xl px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-blue-700">Arrived Hub</div>
                <div className="font-['Manrope'] text-lg font-extrabold text-blue-800 tabular-nums">
                  {kpis.arrivedCount}
                </div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <MapPin size={15} />
              </span>
            </div>

            <div className="col-span-2 safal-glass-subtile rounded-2xl px-3 py-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-xl bg-emerald-50 text-[#064D2B] flex items-center justify-center">
                  <CheckCircle2 size={14} />
                </span>
                <div>
                  <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B8275]">Completed &amp; Verified</div>
                  <div className="text-[10px] font-semibold text-[#557061]">Delivery proofs checked</div>
                </div>
              </div>
              <div className="font-['Manrope'] text-lg font-extrabold text-[#064D2B] tabular-nums">
                {kpis.completed}
              </div>
            </div>
          </div>
        )}
      </section>

      {scope === 'EMPLOYEES' && isAdmin ? (
        <div className="mobile-app-stage">
          <EmployeeFieldTrackingPanel onNotify={onNotify} />
        </div>
      ) : (
        <>
          {/* 2. Sleek Swipeable Active Vehicles Switcher */}
          {trips.length > 0 && (
            <div className="safal-glass-card rounded-2xl p-2.5 space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#12472D]">
                  Switch Active Vehicle ({trips.length})
                </span>
                <span className="text-[10px] font-semibold text-[#6B8275]">Tap pill to focus map</span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {trips.map((t: any) => {
                  const isFocused = activeMapTrip?.id === t.id;
                  const ping = getPingFreshness(t.lastPingAt);
                  const isLive = t.status !== 'COMPLETED' && Boolean(t.lastPingAt) && !ping.isStale;
                  const hasAnyPing = t.status !== 'COMPLETED' && Boolean(t.lastPingAt);
                  const poBadge = isEmployee ? t.tripNumber : t.purchaseOrder?.poNumber || t.tripNumber;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => inspectTrip(t.id)}
                      className={`px-3 py-1.5 rounded-xl border text-[11px] font-['Manrope'] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition active:scale-95 ${
                        isFocused
                          ? 'bg-[#064D2B] text-white border-[#064D2B] shadow-xs'
                          : 'bg-white/85 text-[#12472D] border-[#DCE8DF]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isLive
                            ? 'bg-[#4ADE80] animate-ping'
                            : hasAnyPing
                            ? 'bg-amber-400'
                            : t.status === 'COMPLETED'
                            ? 'bg-blue-400'
                            : 'bg-orange-400'
                        }`}
                      />
                      <span className="font-mono">{t.vehicleNumber}</span>
                      <span className={`text-[9.5px] font-mono ${isFocused ? 'text-white/75' : 'text-[#6B8275]'}`}>
                        ({poBadge})
                      </span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded-full font-extrabold uppercase ${
                          isFocused
                            ? 'bg-white/20 text-white'
                            : isLive
                            ? 'bg-emerald-100 text-[#064D2B]'
                            : hasAnyPing
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-[#EDF5EF] text-[#12472D]'
                        }`}
                      >
                        {isLive ? 'Live' : hasAnyPing ? `Stale ${ping.ageLabel}` : t.status.replace(/_/g, ' ')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Seamless Full-Height Map Card + Docked Telemetry Bar (Zero White Gap) */}
          <div className="safal-glass-card rounded-[24px] overflow-hidden p-1.5 space-y-1.5">
            <div className="rounded-[20px] overflow-hidden border border-[#DCE8DF] h-[360px]">
              <MapboxTruckMap
                trips={trips}
                selectedTripId={activeMapTrip?.id || null}
                onSelectTrip={(id) => inspectTrip(id)}
                height="360px"
                showAllFleet={true}
                compactMobile={true}
                className="border-0 rounded-none shadow-none"
              />
            </div>

            {activeMapTrip && (
              <div
                onClick={() => inspectTrip(activeMapTrip.id)}
                className="rounded-[18px] bg-[#F4FAF6] border border-[#DCE8DF] px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer hover:border-[#087A3E] transition active:scale-[0.99]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-extrabold text-[#064D2B] truncate">
                      {activeMapTrip.vehicleNumber}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md bg-white border border-[#DCE8DF] text-[9.5px] font-bold text-[#325140]">
                      {activeMapPing?.isStale && activeMapTrip.lastPingAt
                        ? activeMapPing.ageLabel
                        : activeMapTrip.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-semibold text-[#557061] truncate mt-0.5">
                    {Math.round(Number(activeMapTrip.currentSpeed || 0))} km/h ·{' '}
                    {activeMapTrip.remainingKm != null ? `${activeMapTrip.remainingKm} km left` : 'GPS standby'} ·{' '}
                    {activeMapTrip.destName}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-xl bg-[#064D2B] text-white text-[10.5px] font-['Manrope'] font-extrabold inline-flex items-center gap-0.5 shrink-0">
                  <span>Inspect</span>
                  <ChevronRight size={12} />
                </span>
              </div>
            )}
          </div>

          {/* 4. Dispatched Fleet Search & Cards */}
          <div className="safal-glass-card rounded-[24px] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-['Manrope'] text-xs font-extrabold uppercase tracking-wider text-[#12472D] flex items-center gap-1.5">
                <Radio size={14} className="text-[#087A3E]" />
                <span>Dispatched Fleet ({filteredTrips.length})</span>
              </h2>
            </div>

            <div className="h-9 px-3 rounded-xl bg-white/85 border border-[#DCE8DF] flex items-center gap-2">
              <Search size={14} className="text-[#6B8275]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search truck #, driver, hub..."
                className="flex-1 bg-transparent border-0 outline-none text-xs font-medium text-[#12472D]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                ['ALL', 'All'],
                ['IN_TRANSIT', 'In Transit'],
                ['LOADING', 'Awaiting'],
                ['DELAYED', 'Delayed'],
                ['ARRIVED', 'Arrived'],
                ['COMPLETED', 'Completed'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusFilter(id)}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-['Manrope'] font-bold border cursor-pointer transition ${
                    statusFilter === id
                      ? 'bg-[#064D2B] text-white border-[#064D2B]'
                      : 'bg-white/85 text-[#4D6B58] border-[#DCE8DF]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredTrips.length === 0 ? (
              <div className="py-6 text-center text-xs font-semibold text-[#6B8275]">
                No fleet consignments match this filter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTrips.map((t: any) => {
                  const hasGps = Boolean(t.lastPingAt);
                  const apk = getApkMeta(t);
                  return (
                    <article
                      key={t.id}
                      onClick={() => inspectTrip(t.id)}
                      className={`rounded-[18px] p-3 border space-y-2 cursor-pointer transition active:scale-[0.99] ${
                        activeMapTrip?.id === t.id
                          ? 'bg-emerald-50/75 border-[#087A3E] shadow-xs'
                          : 'bg-white/85 border-[#DCE8DF] hover:border-[#087A3E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-xs font-extrabold text-[#064D2B]">{t.vehicleNumber}</span>
                            {isAdmin && (
                              <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${apk.badgeClass}`}>
                                {apk.shortLabel}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] font-semibold text-[#5A7566] truncate mt-0.5">
                            {t.tripNumber} · {t.driverName}
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-full text-[9.5px] font-['Manrope'] font-extrabold shrink-0 ${
                            t.status === 'IN_TRANSIT'
                              ? 'bg-emerald-100 text-[#064D2B]'
                              : t.status === 'COMPLETED'
                              ? 'bg-blue-50 text-blue-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {t.status.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="text-[10.5px] font-semibold text-[#12472D] bg-[#F4FAF6] border border-[#E4EFE7] rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2">
                        <span className="truncate">
                          {t.originName && t.originName !== 'Pending Driver Start Location' ? t.originName : 'Driver GPS'} ➔ {t.destName}
                        </span>
                        <span className="font-mono font-extrabold text-[#087A3E] shrink-0">
                          {hasGps && t.remainingKm != null
                            ? `${t.remainingKm} km${t.remainingMin ? ` · ${Math.floor(t.remainingMin / 60)}h ${t.remainingMin % 60}m` : ''}`
                            : '--'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10px] bg-emerald-50/70 border border-emerald-200/70 px-2.5 py-1 rounded-xl text-emerald-950">
                        <span className="inline-flex items-center gap-1 font-semibold truncate">
                          <Package size={11} className="text-[#064D2B] shrink-0" />
                          {t.cargoSummary || 'Fresh Wholesale Produce'}
                        </span>
                        <span className="font-mono font-black text-[#064D2B] shrink-0">
                          {t.totalBoxes ? `${t.totalBoxes} Boxes` : '--'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10px] text-[#5A7566]">
                        <span className="inline-flex items-center gap-1 font-bold text-[#12472D]">
                          <Gauge size={11} className="text-[#087A3E]" />
                          {hasGps ? `${Math.round(Number(t.currentSpeed || 0))} km/h` : 'Not Started'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold truncate">
                          {hasGps ? `Ping: ${getPingFreshness(t.lastPingAt).ageLabel}` : 'Waiting GPS'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {isStrictAdmin && (
                            <button
                              type="button"
                              onClick={(e) => handleDeleteTrip(t, e)}
                              disabled={deletingTripId === t.id}
                              className="p-1 rounded-lg bg-rose-50 text-rose-600 border-0 cursor-pointer"
                              title="Remove from Map"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                          <span className="font-extrabold text-[#064D2B] inline-flex items-center">
                            Details <ChevronRight size={12} />
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 5. Mobile Bottom-Sheet Trip Inspector Modal (100% Parity with Desktop Inspector) */}
      {drawerTrip && (() => {
        const pingInfo = getPingFreshness(drawerTrip.lastPingAt);
        const activeToken: string | undefined =
          drawerTrip.trackingTokens?.[0]?.token || drawerTrip.driverAccessToken;
        const shiftCandidates = purchaseOrders.filter(
          (po) =>
            po.id !== drawerTrip.purchaseOrderId &&
            po.status !== 'CANCELLED' &&
            !String(po.poNumber || '').startsWith('CD/')
        );

        return (
          <div
            className="fixed inset-0 z-50 bg-[#0B1F14]/50 backdrop-blur-[2px] flex items-end justify-center p-2.5"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrawerTrip(null);
            }}
          >
            <div className="w-full max-w-[462px] safal-glass-chrome border border-white/95 rounded-[26px] p-4 space-y-3 shadow-2xl max-h-[88vh] overflow-y-auto text-xs">
              <div className="w-10 h-1 bg-[#DCE8DF] rounded-full mx-auto" />

              {/* Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-base font-extrabold text-[#064D2B]">{drawerTrip.vehicleNumber}</span>
                    <span className="px-2 py-0.5 rounded-full bg-[#EDF5EF] text-[#064D2B] text-[10px] font-bold">
                      {drawerTrip.tripNumber}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#5A7566] font-semibold mt-0.5">
                    {drawerTrip.originName && drawerTrip.originName !== 'Pending Driver Start Location'
                      ? drawerTrip.originName
                      : 'Driver Start Point'}{' '}
                    ➔ {drawerTrip.destName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerTrip(null)}
                  className="w-8 h-8 rounded-full bg-[#F4FAF6] text-[#12472D] flex items-center justify-center border-0 cursor-pointer shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Transit Status, GPS Freshness & Stale Warning */}
              <div className="rounded-2xl bg-[#FFF8F1] border border-orange-200/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#EA580C]">
                      Transit Status
                    </div>
                    <div className="text-sm font-['Manrope'] font-extrabold text-[#12472D] uppercase mt-0.5">
                      {String(drawerTrip.status || '').replace(/_/g, ' ')}
                    </div>
                  </div>
                  {drawerTrip.lastPingAt ? (
                    pingInfo.isStale ? (
                      <span className="text-[10px] text-rose-800 bg-rose-50 border border-rose-300 px-2 py-0.5 rounded-full font-bold">
                        GPS Offline ({pingInfo.ageLabel}) · {pingInfo.fullDateTime}
                      </span>
                    ) : (
                      <span className="text-[10px] text-[#064D2B] bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full font-bold">
                        Live ping: {pingInfo.shortLabel} ({pingInfo.ageLabel})
                      </span>
                    )
                  ) : (
                    <span className="text-[10px] text-orange-700 font-bold bg-orange-50 px-2 py-0.5 rounded-full border border-orange-200">
                      Waiting for Driver GPS
                    </span>
                  )}
                </div>

                {drawerTrip.lastPingAt && pingInfo.isStale && drawerTrip.status !== 'COMPLETED' && (
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-300 text-[10.5px] text-amber-950 font-semibold leading-snug">
                    Signal paused on driver phone since {pingInfo.fullDateTime}. Ask the driver to open the SAFAL Driver App (or tap Sync Now) so background GPS resumes.
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="safal-glass-subtile rounded-xl p-2">
                    <div className="text-[9px] font-bold uppercase text-[#6B8275]">Live Speed</div>
                    <div className="font-mono text-sm font-extrabold text-[#12472D] mt-0.5">
                      {drawerTrip.lastPingAt ? `${Math.round(Number(drawerTrip.currentSpeed || 0))} km/h` : '--'}
                    </div>
                    <div className="text-[9px] font-semibold text-[#5A7566]">
                      {pingInfo.isStale && drawerTrip.lastPingAt
                        ? 'Last known speed'
                        : Number(drawerTrip.currentSpeed || 0) >= 5
                        ? 'Moving'
                        : drawerTrip.lastPingAt
                        ? 'Stationary'
                        : 'Idle'}
                    </div>
                  </div>
                  <div className="safal-glass-subtile rounded-xl p-2">
                    <div className="text-[9px] font-bold uppercase text-[#6B8275]">Distance Left</div>
                    <div className="font-mono text-sm font-extrabold text-[#064D2B] mt-0.5">
                      {drawerTrip.lastPingAt && drawerTrip.remainingKm != null ? `${drawerTrip.remainingKm} km` : '--'}
                    </div>
                    <div className="text-[9px] font-semibold text-[#087A3E] truncate">To {drawerTrip.destName}</div>
                  </div>
                  <div className="safal-glass-subtile rounded-xl p-2">
                    <div className="text-[9px] font-bold uppercase text-[#6B8275]">Live ETA</div>
                    <div className="font-mono text-sm font-extrabold text-[#EA580C] mt-0.5">
                      {drawerTrip.lastPingAt && drawerTrip.remainingMin != null
                        ? drawerTrip.remainingMin === 0
                          ? 'Arrived'
                          : `~${Math.floor(drawerTrip.remainingMin / 60)}h ${drawerTrip.remainingMin % 60}m`
                        : '--'}
                    </div>
                    <div className="text-[9px] font-semibold text-amber-800">
                      {Number(drawerTrip.currentSpeed || 0) >= 5
                        ? `@ ${Math.round(Number(drawerTrip.currentSpeed))} km/h`
                        : 'Est. @ 45 km/h'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Driver APK Status + Contact + Tracking Link Box */}
              <div className="safal-glass-subtile rounded-2xl p-3 space-y-2.5">
                {isAdmin && (() => {
                  const apk = getApkMeta(drawerTrip);
                  return (
                    <div className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${apk.badgeClass}`}>
                      {apk.state === 'ACTIVE' ? (
                        <ShieldCheck size={15} className="shrink-0 mt-0.5" />
                      ) : apk.state === 'DOWNLOADED' ? (
                        <Download size={15} className="shrink-0 mt-0.5" />
                      ) : (
                        <Smartphone size={15} className="shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-bold">{apk.title}</div>
                        <div className="text-[10.5px] opacity-85 leading-snug">{apk.subtitle}</div>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E4EFE7]">
                  <div>
                    <div className="text-[9.5px] font-bold uppercase text-[#6B8275]">Driver Contact</div>
                    <div className="text-xs font-extrabold text-[#12472D]">{drawerTrip.driverName}</div>
                  </div>
                  {drawerTrip.driverPhone && (
                    <a
                      href={`tel:${drawerTrip.driverPhone}`}
                      className="px-3 py-1.5 rounded-xl bg-[#064D2B] text-white text-xs font-bold inline-flex items-center gap-1 no-underline"
                    >
                      <Phone size={12} /> {drawerTrip.driverPhone}
                    </a>
                  )}
                </div>

                {isAdmin && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-[#5A7566]">
                        Driver Live Tracking Link (No Login)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRegenerateToken(drawerTrip.id)}
                        className="text-[10px] font-bold text-[#064D2B] underline bg-transparent border-0 cursor-pointer"
                      >
                        {activeToken ? 'Regenerate Link' : 'Generate Link'}
                      </button>
                    </div>

                    {activeToken ? (
                      <>
                        <div className="p-2 rounded-xl bg-white/90 border border-[#DCE8DF] font-mono text-[10px] text-[#325140] break-all select-all">
                          {buildDriverTrackingUrl(activeToken)}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyDriverLink(activeToken)}
                            className="py-2 px-2.5 rounded-xl bg-[#064D2B] text-white text-[11px] font-bold flex items-center justify-center gap-1 border-0 cursor-pointer"
                          >
                            {copiedToken ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedToken ? 'Copied' : 'Copy Link'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleShareWhatsApp(
                                activeToken,
                                drawerTrip.driverPhone || '',
                                drawerTrip.vehicleNumber,
                                drawerTrip.tripNumber,
                                drawerTrip.originName,
                                drawerTrip.destName
                              )
                            }
                            className="py-2 px-2.5 rounded-xl bg-[#25D366] text-gray-950 text-[11px] font-black flex items-center justify-center gap-1 border-0 cursor-pointer"
                          >
                            <Share2 size={12} />
                            <span>Share WhatsApp</span>
                          </button>

                          <a
                            href={`/track/${activeToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="py-2 px-2.5 rounded-xl bg-white border border-[#DCE8DF] text-[#12472D] text-[11px] font-bold flex items-center justify-center gap-1 no-underline"
                          >
                            <ExternalLink size={12} />
                            <span>Open Test</span>
                          </a>

                          <a
                            href="/downloads/safal-driver.apk"
                            download="safal-driver.apk"
                            className="py-2 px-2.5 rounded-xl bg-orange-50 border border-orange-200 text-[#EA580C] text-[11px] font-bold flex items-center justify-center gap-1 no-underline"
                          >
                            <Truck size={12} />
                            <span>Driver APK</span>
                          </a>
                        </div>
                      </>
                    ) : (
                      <div className="p-2.5 rounded-xl bg-white/85 border border-dashed border-[#DCE8DF] flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#6B8275] font-semibold">No active driver link</span>
                        <button
                          type="button"
                          onClick={() => handleRegenerateToken(drawerTrip.id)}
                          className="px-3 py-1.5 rounded-xl bg-[#064D2B] text-white text-[11px] font-bold border-0 cursor-pointer"
                        >
                          Generate Link
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Load & Fruit Varieties */}
              <div className="rounded-2xl bg-emerald-50/75 border border-emerald-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                    <Package size={14} className="text-[#064D2B]" /> Load &amp; Fruit Varieties
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 font-mono font-black text-[#064D2B] text-[10.5px]">
                    {drawerTrip.totalBoxes ? `${drawerTrip.totalBoxes} Total Boxes` : 'Produce Load'}
                  </span>
                </div>
                {Array.isArray(drawerTrip.loadItems) && drawerTrip.loadItems.length > 0 ? (
                  <div className="space-y-1">
                    {drawerTrip.loadItems.map((item: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200/80 text-[11px]"
                      >
                        <span className="font-bold text-gray-900">
                          {item.fruitName}
                          {item.varietyGrade ? (
                            <span className="text-gray-500 font-semibold"> • {item.varietyGrade}</span>
                          ) : null}
                        </span>
                        <span className="font-mono font-black text-[#064D2B]">
                          {item.quantity} {item.unit || 'BOX'}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-emerald-900 font-semibold bg-white px-2.5 py-1.5 rounded-xl border border-emerald-200/80">
                    {drawerTrip.cargoSummary || 'Fresh Wholesale Fruits'}
                  </div>
                )}
              </div>

              {/* Linked Purchase Order + Shift Vehicle to Another PO */}
              {!isEmployee && (
                <div className="safal-glass-subtile rounded-2xl p-3 space-y-2">
                  {drawerTrip.purchaseOrder ? (
                    <>
                      <div className="font-bold text-[#12472D] flex items-center justify-between gap-2">
                        <span>Linked Purchase Order</span>
                        <span className="font-mono text-[#064D2B] font-black">
                          {drawerTrip.purchaseOrder.poNumber}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#5A7566]">
                        Gross Value:{' '}
                        <strong className="text-[#12472D]">
                          ₹{Number(drawerTrip.purchaseOrder.grandTotal || 0).toLocaleString('en-IN')}
                        </strong>
                      </div>
                      {drawerTrip.purchaseOrder.vendorProfile && (
                        <div className="text-[11px] text-[#5A7566]">
                          Vendor Partner:{' '}
                          <strong className="text-[#12472D]">{drawerTrip.purchaseOrder.vendorProfile.businessName}</strong>{' '}
                          ({drawerTrip.purchaseOrder.vendorProfile.vendorId})
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-[11px] text-[#5A7566] font-semibold">
                      Standalone Live Trip (Not yet linked to a Purchase Order)
                    </div>
                  )}

                  {isStrictAdmin && (
                    <div className="pt-1.5 border-t border-[#E4EFE7] space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowDrawerShift((prev) => !prev);
                          if (shiftCandidates.length > 0 && !drawerShiftPoId) {
                            setDrawerShiftPoId(shiftCandidates[0].id);
                          }
                        }}
                        className="w-full py-2 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ArrowRightLeft size={13} />
                        <span>
                          {drawerTrip.purchaseOrder ? 'Shift Vehicle & Live Trip to Another PO' : 'Link / Shift Live Trip to PO'}
                        </span>
                      </button>

                      {showDrawerShift && (
                        <div className="p-2.5 bg-white border border-indigo-200 rounded-xl space-y-2">
                          <select
                            value={drawerShiftPoId}
                            onChange={(e) => setDrawerShiftPoId(e.target.value)}
                            className="w-full h-9 px-2 border border-indigo-300 rounded-lg text-[11px] font-bold text-gray-900 bg-white"
                          >
                            <option value="">-- Select Target PO --</option>
                            {shiftCandidates.map((po) => (
                              <option key={po.id} value={po.id}>
                                {po.poNumber} • {po.vendorProfile?.businessName || po.supplierName || 'SAFAL PO'}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!drawerShiftPoId || shiftingTrip}
                            onClick={async () => {
                              try {
                                setShiftingTrip(true);
                                const res = await api.shiftTruckTripToPO(drawerTrip.id, drawerShiftPoId);
                                onNotify(res?.message || 'Live trip shifted to Target PO!');
                                setShowDrawerShift(false);
                                await loadTrips();
                                await inspectTrip(drawerTrip.id);
                              } catch (err: any) {
                                onNotify(err.message || 'Failed to shift trip');
                              } finally {
                                setShiftingTrip(false);
                              }
                            }}
                            className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold border-0 cursor-pointer"
                          >
                            {shiftingTrip ? 'Shifting...' : 'Confirm Shift to Selected PO'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Milestone Audit Trail */}
              <div className="safal-glass-subtile rounded-2xl p-3 space-y-2">
                <h4 className="font-bold text-[#12472D] uppercase text-[10.5px] flex items-center gap-1.5 m-0">
                  <Clock size={13} className="text-[#064D2B]" /> Milestone Audit Trail
                </h4>
                <div className="space-y-2 border-l-2 border-emerald-300 pl-3 ml-1.5">
                  {!drawerTrip.milestones || drawerTrip.milestones.length === 0 ? (
                    <div className="text-[#6B8275] text-[11px]">No milestones recorded yet.</div>
                  ) : (
                    drawerTrip.milestones.map((m: any) => (
                      <div key={m.id} className="relative">
                        <div className="absolute -left-[19px] top-1 w-2.5 h-2.5 rounded-full bg-[#064D2B] border border-white" />
                        <div className="font-bold text-[#12472D] text-[11px]">{m.title}</div>
                        {m.description && <div className="text-[10px] text-[#5A7566]">{m.description}</div>}
                        <div className="text-[9.5px] text-[#087A3E] font-mono">
                          {new Date(m.recordedAt).toLocaleString()}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Uploaded Delivery Proofs & Admin Verification */}
              {drawerTrip.deliveryProofs && drawerTrip.deliveryProofs.length > 0 && (
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                  <div className="flex items-center justify-between font-bold text-emerald-950">
                    <span className="flex items-center gap-1.5">
                      <Camera size={14} /> Uploaded Delivery Proofs
                    </span>
                    {drawerTrip.deliveryProofs[0].verified ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#064D2B] font-bold text-[10px]">
                        Verified ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-orange-100 text-[#EA580C] font-bold text-[10px]">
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
                        className="w-16 h-16 rounded-xl overflow-hidden border border-emerald-300 shrink-0 block"
                      >
                        <img src={u} alt={`Proof ${idx + 1}`} className="w-full h-full object-cover" />
                      </a>
                    ))}
                    {drawerTrip.deliveryProofs[0].weighmentSlipUrl && (
                      <a
                        href={drawerTrip.deliveryProofs[0].weighmentSlipUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="w-16 h-16 rounded-xl bg-white border border-emerald-300 shrink-0 flex flex-col items-center justify-center text-[#064D2B] text-[9.5px] font-bold p-1 text-center no-underline"
                      >
                        <FileText size={16} /> Weighment
                      </a>
                    )}
                  </div>

                  {isAdmin && !drawerTrip.deliveryProofs[0].verified && (
                    <button
                      type="button"
                      onClick={() => handleVerifyDelivery(drawerTrip.id, drawerTrip.deliveryProofs[0].id)}
                      className="w-full py-2.5 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-bold text-xs shadow-xs border-0 cursor-pointer"
                    >
                      Verify Proof &amp; Mark Consignment Completed
                    </button>
                  )}
                </div>
              )}

              {isStrictAdmin && (
                <button
                  type="button"
                  onClick={() => handleDeleteTrip(drawerTrip)}
                  disabled={deletingTripId === drawerTrip.id}
                  className="w-full py-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={14} /> {deletingTripId === drawerTrip.id ? 'Removing...' : 'Remove from Live Maps'}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* 6. In-App Mobile Assign & Dispatch Truck Bottom-Sheet Modal */}
      {showAssignModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1F14]/55 backdrop-blur-[2px] flex items-end justify-center p-2.5"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAssignModal(false);
              setCoordsValidationError('');
            }
          }}
        >
          <form
            onSubmit={handleCreateTrip}
            className="w-full max-w-[462px] safal-glass-chrome border border-white/95 rounded-[26px] overflow-hidden shadow-2xl max-h-[90vh] flex flex-col text-xs"
          >
            <div className="p-4 border-b border-[#E4EFE7] flex items-center justify-between shrink-0 bg-white/90">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#EA580C] flex items-center justify-center shrink-0 border border-orange-200">
                  <Truck size={18} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-['Manrope'] font-extrabold text-[#12472D] truncate">
                    Allot Vehicle &amp; Dispatch Link
                  </h3>
                  <p className="text-[10px] text-[#5A7566] truncate">
                    Live route starts automatically from driver GPS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAssignModal(false);
                  setCoordsValidationError('');
                }}
                className="w-8 h-8 rounded-full bg-[#F4FAF6] text-[#12472D] flex items-center justify-center border-0 cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3">
              <div>
                <label className="block font-bold text-[#12472D] mb-1 text-[11px]">
                  Link Existing Purchase Order (Optional)
                </label>
                <select
                  value={selectedPOId}
                  onChange={(e) => handleSelectPO(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-[#DCE8DF] bg-white text-xs font-semibold text-[#12472D] outline-none"
                >
                  <option value="">-- Independent Dispatch (No PO Link) --</option>
                  {purchaseOrders.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.poNumber} • {po.supplier?.name || po.vendorProfile?.businessName || 'Procurement'} (₹
                      {Number(po.grandTotal || 0).toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className="block font-bold text-[#12472D] mb-1 text-[11px]">
                    Vehicle Registration Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="Enter vehicle plate (e.g. TS08UA1234)"
                    className="w-full p-2.5 rounded-xl border border-[#DCE8DF] bg-white text-xs font-mono font-bold uppercase outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-[#12472D] mb-1 text-[11px]">Driver Full Name *</label>
                    <input
                      type="text"
                      required
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder="Driver name"
                      className="w-full p-2.5 rounded-xl border border-[#DCE8DF] bg-white text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#12472D] mb-1 text-[11px]">Driver Mobile *</label>
                    <input
                      type="tel"
                      required
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      placeholder="10-digit mobile"
                      className="w-full p-2.5 rounded-xl border border-[#DCE8DF] bg-white text-xs font-mono outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-[#F4FAF6] border border-[#DCE8DF] space-y-2.5">
                <div className="text-[10.5px] font-['Manrope'] font-extrabold uppercase tracking-wider text-[#064D2B] flex items-center gap-1.5">
                  <Navigation size={12} className="text-[#EA580C]" /> Destination &amp; Start Location
                </div>

                {coordsValidationError && (
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-[10.5px] font-semibold flex items-start gap-1.5">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span>{coordsValidationError}</span>
                  </div>
                )}

                {/* Destination Hub */}
                <div className="relative space-y-1.5">
                  <label className="block font-bold text-[#12472D] text-[11px] flex items-center gap-1">
                    <MapPin size={12} className="text-[#EA580C]" /> Destination Hub *
                  </label>
                  <select
                    value={SAFAL_HUB_LOCATIONS.find((h) => h.label === destName)?.key || ''}
                    onChange={(e) => {
                      const hub = SAFAL_HUB_LOCATIONS.find((h) => h.key === e.target.value);
                      if (hub) {
                        setDestName(hub.label);
                        setDestAddress(`${hub.marketName} • ${hub.address}`);
                        setDestLat(hub.lat);
                        setDestLng(hub.lng);
                        setActiveGeoTarget(null);
                        setGeoResults([]);
                        setCoordsValidationError('');
                      } else {
                        setDestName('');
                        setDestAddress('');
                        setDestLat('');
                        setDestLng('');
                      }
                    }}
                    className="w-full p-2 rounded-xl border border-[#DCE8DF] bg-white text-xs font-bold text-[#12472D] outline-none"
                  >
                    <option value="">-- Select SAFAL Hub (8 Exact Locations) --</option>
                    {SAFAL_HUB_LOCATIONS.map((hub) => (
                      <option key={hub.key} value={hub.key}>
                        {hub.key} — {hub.marketName}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    required
                    value={destName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDestName(val);
                      setDestLat('');
                      setDestLng('');
                      handleSearchLocations(val, 'dest');
                    }}
                    placeholder="Or search custom destination via Mapbox..."
                    className="w-full p-2 rounded-xl border border-[#DCE8DF] bg-white text-xs outline-none"
                  />

                  {activeGeoTarget === 'dest' && geoResults.length > 0 && (
                    <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#DCE8DF] rounded-xl shadow-xl max-h-40 overflow-y-auto divide-y divide-gray-100">
                      {geoResults.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectGeoSuggestion(item)}
                          className="w-full text-left px-3 py-2 hover:bg-orange-50 text-xs border-0 bg-transparent cursor-pointer"
                        >
                          <div className="font-bold text-gray-900">{item.name}</div>
                          <div className="text-[10px] text-gray-500 truncate">{item.placeName}</div>
                        </button>
                      ))}
                    </div>
                  )}

                  {destLat !== '' && destLng !== '' ? (
                    <div className="text-[10px] text-[#064D2B] font-mono font-bold">
                      ✓ Exact Hub Pin: {Number(destLat).toFixed(5)}, {Number(destLng).toFixed(5)}
                    </div>
                  ) : (
                    <div className="text-[10px] text-[#EA580C] font-semibold">
                      Select a hub above or search destination
                    </div>
                  )}
                </div>

                {/* Origin Optional */}
                <div className="relative space-y-1">
                  <label className="block font-bold text-[#12472D] text-[11px] flex items-center gap-1">
                    <MapPin size={12} className="text-[#064D2B]" /> Origin (Optional — Auto GPS at Start)
                  </label>
                  <input
                    type="text"
                    value={originName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOriginName(val);
                      setOriginLat('');
                      setOriginLng('');
                      handleSearchLocations(val, 'origin');
                    }}
                    placeholder="Leave blank to use Driver's Start GPS..."
                    className="w-full p-2 rounded-xl border border-[#DCE8DF] bg-white text-xs outline-none"
                  />
                  {activeGeoTarget === 'origin' && geoResults.length > 0 && (
                    <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#DCE8DF] rounded-xl shadow-xl max-h-40 overflow-y-auto divide-y divide-gray-100">
                      {geoResults.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectGeoSuggestion(item)}
                          className="w-full text-left px-3 py-2 hover:bg-emerald-50 text-xs border-0 bg-transparent cursor-pointer"
                        >
                          <div className="font-bold text-gray-900">{item.name}</div>
                          <div className="text-[10px] text-gray-500 truncate">{item.placeName}</div>
                        </button>
                      ))}
                    </div>
                  )}
                  {geoSearching && (
                    <div className="text-[10px] text-[#064D2B] font-semibold flex items-center gap-1">
                      <RefreshCw size={10} className="animate-spin" /> Searching Mapbox...
                    </div>
                  )}
                  {originLat !== '' && originLng !== '' && (
                    <div className="text-[10px] text-[#064D2B] font-mono font-bold">
                      ✓ {Number(originLat).toFixed(4)}, {Number(originLng).toFixed(4)}
                    </div>
                  )}
                </div>
              </div>

              {previewDistanceKm !== null && originLat !== '' && destLat !== '' && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-[11px] text-emerald-950">
                  <span className="font-bold flex items-center gap-1">
                    <Navigation size={13} className="text-[#064D2B]" /> Highway Route Est.:
                  </span>
                  <span className="font-mono font-black text-[#064D2B]">
                    {previewDistanceKm} km • {Math.floor((previewDurationMin || 0) / 60)}h {(previewDurationMin || 0) % 60}m
                  </span>
                </div>
              )}

              <div>
                <label className="block font-bold text-[#12472D] mb-1 text-[11px]">
                  Cargo Produce &amp; Box Count
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={cargoSummary}
                    onChange={(e) => setCargoSummary(e.target.value)}
                    placeholder="Produce (e.g. Apples)"
                    className="p-2 rounded-xl border border-[#DCE8DF] bg-white text-xs outline-none"
                  />
                  <input
                    type="number"
                    value={totalBoxes}
                    onChange={(e) => setTotalBoxes(e.target.value)}
                    placeholder="Total boxes"
                    className="p-2 rounded-xl border border-[#DCE8DF] bg-white text-xs outline-none"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-orange-50/75 border border-orange-200 text-[10.5px] text-gray-800 space-y-0.5">
                <div className="font-black flex items-center gap-1 text-[#EA580C]">
                  <Navigation size={11} /> Exact Live Workflow:
                </div>
                <div>• Trip starts cleanly as ASSIGNED (zero simulated GPS)</div>
                <div>• Share link via WhatsApp or install SAFAL Driver APK</div>
                <div>• Route &amp; ETA stream automatically when driver taps START TRIP</div>
              </div>
            </div>

            <div className="p-3.5 bg-white/95 border-t border-[#E4EFE7] flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowAssignModal(false);
                  setCoordsValidationError('');
                }}
                className="px-3.5 py-2.5 rounded-xl border border-[#DCE8DF] bg-white text-[#12472D] font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingTrip || destLat === '' || destLng === ''}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-extrabold text-xs shadow-sm border-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submittingTrip ? 'Allotting & Generating...' : 'Allot Vehicle & Generate Driver Link'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
