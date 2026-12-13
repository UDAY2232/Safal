import React, { useState, useEffect } from 'react';
import {
  Truck,
  MapPin,
  Navigation,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Phone,
  Gauge,
  Search,
  RefreshCw,
  Plus,
  Share2,
  Copy,
  ExternalLink,
  Camera,
  FileText,
  X,
  ChevronRight,
  Check,
  Trash2,
  Smartphone,
  ShieldCheck,
  Download,
  Package,
  ArrowRightLeft,
  Users,
  Radio,
} from 'lucide-react';
import { api } from '../services/api';
import { MapboxTruckMap, TripMapItem } from '../components/tracking/MapboxTruckMap';
import { EmployeeFieldTrackingPanel } from '../components/tracking/EmployeeFieldTrackingPanel';
import { useAuth } from '../context/AuthContext';
import { SAFAL_HUB_LOCATIONS, resolveSafalHubLocation } from '../types';
import { buildDriverTrackingUrl, buildDriverApkUrl } from '../utils/trackingLinks';

interface LiveTrackingPageProps {
  onNotify: (msg: string) => void;
  onNavigate?: (page: string) => void;
  initialOrderId?: string;
  initialSearch?: string;
}

function getPingFreshness(lastPingAt?: string | Date | null) {
  if (!lastPingAt) {
    return { isStale: true, ageLabel: '', fullDateTime: '', shortLabel: 'No GPS yet' };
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
    fullDateTime: d.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    shortLabel: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

function getApkStatusMeta(trip: any) {
  if (trip?.apkActiveAt || trip?.gpsSource === 'ANDROID_APK') {
    return {
      state: 'ACTIVE' as const,
      shortLabel: 'APK Installed',
      badgeClass: 'bg-emerald-50 text-[#0C831F] border-emerald-200',
      title: 'SAFAL Driver APK Active',
      subtitle: trip?.apkActiveAt
        ? `App active since ${new Date(trip.apkActiveAt).toLocaleString()} • Screen-off background GPS`
        : 'Running inside SAFAL Driver Android APK • Screen-off background GPS',
    };
  }
  if (trip?.apkDownloadedAt) {
    return {
      state: 'DOWNLOADED' as const,
      shortLabel: 'APK Downloaded',
      badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
      title: 'APK Downloaded (Waiting Open)',
      subtitle: `Downloaded at ${new Date(trip.apkDownloadedAt).toLocaleString()} — waiting for driver to open link in App`,
    };
  }
  return {
    state: 'PENDING' as const,
    shortLabel: 'APK Not Downloaded',
    badgeClass: 'bg-gray-100 text-gray-600 border-gray-200',
    title: 'APK Not Downloaded Yet',
    subtitle: 'Driver is on browser only (or has not opened APK download link yet)',
  };
}

export const LiveTrackingPage: React.FC<LiveTrackingPageProps> = ({
  onNotify,
  initialOrderId,
  initialSearch,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const isStrictAdmin = user?.role === 'ADMIN';
  const isEmployee = user?.role === 'EMPLOYEE';

  const [trips, setTrips] = useState<TripMapItem[]>([]);
  const [trackingScope, setTrackingScope] = useState<'TRUCKS' | 'EMPLOYEES'>('TRUCKS');
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Drawer & Modal States
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [drawerTrip, setDrawerTrip] = useState<any | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [showDrawerShift, setShowDrawerShift] = useState(false);
  const [drawerShiftPoId, setDrawerShiftPoId] = useState('');
  const [shiftingTrip, setShiftingTrip] = useState(false);

  // New Trip Form State — completely blank by default, ZERO pre-suggested or hardcoded locations
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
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
  const [submittingTrip, setSubmittingTrip] = useState(false);
  const [previewDistanceKm, setPreviewDistanceKm] = useState<number | null>(null);
  const [previewDurationMin, setPreviewDurationMin] = useState<number | null>(null);
  const [coordsValidationError, setCoordsValidationError] = useState('');

  // Mapbox Geocoding search states
  const [activeGeoTarget, setActiveGeoTarget] = useState<'origin' | 'dest' | null>(null);
  const [geoResults, setGeoResults] = useState<any[]>([]);
  const [geoSearching, setGeoSearching] = useState(false);

  // 1. Load active trips
  const loadTrips = async () => {
    try {
      const data = await api.getActiveTruckTrips();
      if (Array.isArray(data)) {
        setTrips(data);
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
    const interval = setInterval(loadTrips, 5000);
    const onLiveSync = (e: any) => {
      const evt = e?.detail;
      if (!evt) return;
      if (evt.type === 'TRUCK_GPS_UPDATE' && evt.entityId && evt.metadata) {
        const m = evt.metadata;
        const patchTrip = (t: any) =>
          t && t.id === evt.entityId
            ? {
                ...t,
                currentLat: m.lat ?? t.currentLat,
                currentLng: m.lng ?? t.currentLng,
                currentBearing: m.bearing ?? t.currentBearing,
                currentSpeed: m.speed ?? t.currentSpeed,
                currentAccuracy: m.accuracy ?? t.currentAccuracy,
                temperature: m.temperature ?? t.temperature,
                remainingKm: m.remainingKm ?? t.remainingKm,
                remainingMin: m.remainingMin ?? t.remainingMin,
                status: m.status ?? t.status,
                condition: m.condition ?? t.condition,
                gpsSource: m.gpsSource ?? t.gpsSource,
                apkActiveAt: m.apkActiveAt ?? t.apkActiveAt,
                lastPingAt: new Date(m.timestamp || Date.now()).toISOString(),
                ...(m.routeGeometry ? { routeGeometry: m.routeGeometry } : {}),
              }
            : t;
        setTrips((prev) => prev.map(patchTrip));
        if (selectedTripId === evt.entityId) {
          setDrawerTrip((prev: any) => patchTrip(prev));
        }
      } else if (evt.type === 'TRUCK_STATUS_UPDATE' || evt.type === 'PO_UPDATED') {
        loadTrips();
      }
    };
    window.addEventListener('safal_live_sync', onLiveSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('safal_live_sync', onLiveSync);
    };
  }, [selectedTripId]);

  // Auto-select specific trip when navigated from a specific PO / Vehicle row
  useEffect(() => {
    if ((initialOrderId || initialSearch) && trips.length > 0) {
      const target = trips.find(
        (t: any) =>
          (initialOrderId && (t.purchaseOrderId === initialOrderId || t.id === initialOrderId)) ||
          (initialSearch &&
            (t.vehicleNumber?.toLowerCase() === initialSearch.toLowerCase() ||
              t.tripNumber?.toLowerCase() === initialSearch.toLowerCase() ||
              t.purchaseOrder?.poNumber?.toLowerCase() === initialSearch.toLowerCase()))
      );
      if (target && selectedTripId !== target.id) {
        loadTripDrawer(target.id);
      }
    }
  }, [initialOrderId, initialSearch, trips]);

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
      if (!detail?.type) return;

      if (detail.type === 'TRUCK_GPS_UPDATE' && detail.metadata?.tripId) {
        const m = detail.metadata;
        setTrips((prev) =>
          prev.map((t) =>
            t.id === m.tripId
              ? {
                  ...t,
                  currentLat: m.lat ?? t.currentLat,
                  currentLng: m.lng ?? t.currentLng,
                  currentBearing: m.bearing ?? t.currentBearing,
                  currentSpeed: m.speed ?? t.currentSpeed,
                  lastPingAt: m.timestamp ? new Date(m.timestamp).toISOString() : t.lastPingAt,
                  remainingKm: m.remainingKm ?? t.remainingKm,
                  remainingMin: m.remainingMin ?? t.remainingMin,
                  routeGeometry: m.routeGeometry ?? t.routeGeometry,
                  status: m.status ?? t.status,
                  condition: m.condition ?? t.condition,
                  apkDownloadedAt: m.apkDownloadedAt ?? t.apkDownloadedAt,
                  apkActiveAt: m.apkActiveAt ?? t.apkActiveAt,
                  gpsSource: m.gpsSource ?? t.gpsSource,
                }
              : t
          )
        );
        if (selectedTripId === m.tripId) {
          setDrawerTrip((prev: any) =>
            prev
              ? {
                  ...prev,
                  currentLat: m.lat ?? prev.currentLat,
                  currentLng: m.lng ?? prev.currentLng,
                  currentSpeed: m.speed ?? prev.currentSpeed,
                  lastPingAt: m.timestamp ? new Date(m.timestamp).toISOString() : prev.lastPingAt,
                  remainingKm: m.remainingKm ?? prev.remainingKm,
                  remainingMin: m.remainingMin ?? prev.remainingMin,
                  routeGeometry: m.routeGeometry ?? prev.routeGeometry,
                  apkDownloadedAt: m.apkDownloadedAt ?? prev.apkDownloadedAt,
                  apkActiveAt: m.apkActiveAt ?? prev.apkActiveAt,
                  gpsSource: m.gpsSource ?? prev.gpsSource,
                }
              : prev
          );
        }
        return;
      }

      if (
        detail.type === 'TRUCK_STATUS_UPDATE' ||
        detail.type === 'TRUCK_TRIP_CREATED' ||
        detail.type === 'TRUCK_TRIP_REMOVED' ||
        detail.type === 'DELIVERY_PROOF_SUBMITTED' ||
        detail.type === 'PO_UPDATED'
      ) {
        loadTrips();
        if (detail.type === 'TRUCK_TRIP_REMOVED' && selectedTripId === detail.entityId) {
          setSelectedTripId(null);
          setDrawerTrip(null);
        } else if (selectedTripId && detail.entityId === selectedTripId) {
          loadTripDrawer(selectedTripId);
        }
      }
    };

    window.addEventListener('safal_live_sync', handleSync);
    return () => window.removeEventListener('safal_live_sync', handleSync);
  }, [selectedTripId]);

  const handleDeleteTripFromMap = async (
    trip: { id: string; vehicleNumber?: string; tripNumber?: string },
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    const label = `${trip.vehicleNumber || 'Truck'}${trip.tripNumber ? ` (${trip.tripNumber})` : ''}`;
    if (
      !window.confirm(
        `Delete ${label} from Live Maps?\n\nNote: Purchase Orders, Vendor records, and financial data will remain safely preserved in ERP.`
      )
    ) {
      return;
    }
    try {
      setDeletingTripId(trip.id);
      await api.removeTruckTripFromMap(trip.id);
      setTrips((prev) => prev.filter((item) => item.id !== trip.id));
      if (selectedTripId === trip.id) {
        setSelectedTripId(null);
        setDrawerTrip(null);
      }
      window.dispatchEvent(
        new CustomEvent('safal_live_sync', { detail: { type: 'TRUCK_TRIP_REMOVED', entityId: trip.id } })
      );
      onNotify(`${label} removed from Live Maps (ERP records preserved).`);
    } catch (err: any) {
      onNotify(err.message || 'Failed to remove trip from Live Maps');
    } finally {
      setDeletingTripId(null);
    }
  };

  const loadTripDrawer = async (id: string) => {
    try {
      setSelectedTripId(id);
      const res = await api.getTruckTripById(id);
      setDrawerTrip(res);
    } catch (err: any) {
      onNotify('Could not load trip details: ' + err.message);
    }
  };

  // Handle PO Selection in Create Modal — load real origin & destination dynamically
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

      // Extract Destination from PO deliveryAddress and match exact SAFAL Hub coordinates first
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
        } catch (_) {}
      }

      // Extract Origin from PO orderPersonPlace dynamically (optional until driver starts)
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
        } catch (_) {
        } finally {
          setGeoSearching(false);
        }
      }
    }
  };

  // Calculate Route Preview only when both origin and destination are selected
  const handleCalculateRoutePreview = async () => {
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
    } catch (err) {
      console.warn('Route preview failed:', err);
    }
  };

  useEffect(() => {
    if (showAssignModal && originLat !== '' && originLng !== '' && destLat !== '' && destLng !== '') {
      handleCalculateRoutePreview();
    }
  }, [originLat, originLng, destLat, destLng, showAssignModal]);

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
    } catch (err) {
      console.warn('Geocoding search failed:', err);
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

  // Submit Create Trip — destination required, origin optional (captured from driver GPS on Start Trip)
  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleNumber.trim() || !driverName.trim() || !driverPhone.trim()) {
      alert('Please fill in vehicle number, driver name, and driver phone.');
      return;
    }
    if (!destName.trim() || destLat === '' || destLng === '' || isNaN(Number(destLat)) || isNaN(Number(destLng))) {
      alert('Please search and select a valid Destination from Mapbox search.');
      return;
    }

    const dLat = Number(destLat);
    const dLng = Number(destLng);
    const hasOriginCoords = originLat !== '' && originLng !== '' && !isNaN(Number(originLat)) && !isNaN(Number(originLng));
    const oLat = hasOriginCoords ? Number(originLat) : undefined;
    const oLng = hasOriginCoords ? Number(originLng) : undefined;

    if (hasOriginCoords && Math.abs(oLat! - dLat) < 0.01 && Math.abs(oLng! - dLng) < 0.01) {
      alert('Origin and destination appear to be the same location.');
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

      if (res && res.trip) {
        onNotify(`Trip ${res.trip.tripNumber} allotted! Share link with driver — route begins when driver taps Start Trip.`);
        setShowAssignModal(false);
        setSelectedPOId(''); setVehicleNumber(''); setDriverName(''); setDriverPhone('');
        setOriginName(''); setOriginAddress(''); setOriginLat(''); setOriginLng('');
        setDestName(''); setDestAddress(''); setDestLat(''); setDestLng('');
        setCargoSummary(''); setTotalBoxes(''); setPreviewDistanceKm(null); setPreviewDurationMin(null);
        await loadTrips();
        loadTripDrawer(res.trip.id);
      }
    } catch (err: any) {
      alert('Error creating trip: ' + (err.message || 'Unknown error'));
    } finally {
      setSubmittingTrip(false);
    }
  };

  const handleCopyLink = (token: string) => {
    const fullUrl = buildDriverTrackingUrl(token);
    navigator.clipboard.writeText(fullUrl);
    setCopiedToken(true);
    onNotify('Hosted Driver tracking link copied to clipboard!');
    setTimeout(() => setCopiedToken(false), 2500);
  };

  const handleShareWhatsApp = (token: string, phone: string, veh: string, tripNum: string, origin: string = '', dest: string = '') => {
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
    const cleanPhone = phone.replace(/[^0-9]/g, '');
    const targetPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    window.open(`https://wa.me/${targetPhone}?text=${text}`, '_blank');
  };

  const handleRegenerateToken = async (tripId: string) => {
    try {
      await api.regenerateTruckTripToken(tripId);
      onNotify('New driver tracking link generated!');
      loadTripDrawer(tripId);
      loadTrips();
    } catch (err: any) {
      alert('Error regenerating token: ' + err.message);
    }
  };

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
    if (statusFilter === 'LOADING') return ['LOADING', 'ASSIGNED', 'ACCEPTED', 'VEHICLE_CONFIRMED'].includes(t.status);
    if (statusFilter === 'DELAYED') return t.condition === 'DELAYED_GPS' || t.status === 'DELAYED' || t.status === 'BREAKDOWN';
    if (statusFilter === 'ARRIVED') return t.status === 'ARRIVED';
    if (statusFilter === 'COMPLETED') return t.status === 'COMPLETED';
    return true;
  });

  const totalActive = trips.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED').length;
  const assignedCount = trips.filter((t) => ['ASSIGNED', 'ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING'].includes(t.status)).length;
  const liveGpsCount = trips.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED' && Boolean(t.lastPingAt)).length;
  const arrivedCount = trips.filter((t) => t.status === 'ARRIVED').length;
  const completedToday = trips.filter((t) => t.status === 'COMPLETED').length;

  return (
    <div className="flex flex-col gap-4 font-['Manrope'] pb-12">
      {/* Bright Swiggy/Instamart Style Light Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-gray-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F] animate-pulse" />
            <span className="text-[11px] font-black uppercase tracking-widest text-[#0C831F]">
              LIVE DELIVERY &amp; FLEET TRACKING
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-gray-900 mt-1 flex items-center gap-2">
            <Truck className="text-[#FC8019]" size={26} />
            Live Truck Tracking &amp; Driver Dispatch
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Real-time driver GPS tracking from trip start point to destination hub. Zero pre-filled or simulated routes.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-start sm:self-center">
          {isAdmin && (
            <div className="inline-flex rounded-xl bg-gray-100 p-1 border border-gray-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setTrackingScope('TRUCKS')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                  trackingScope === 'TRUCKS'
                    ? 'bg-[#064D2B] text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Truck size={14} /> Live Trucks
              </button>
              <button
                type="button"
                onClick={() => setTrackingScope('EMPLOYEES')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                  trackingScope === 'EMPLOYEES'
                    ? 'bg-[#064D2B] text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Users size={14} /> Field Employees
              </button>
            </div>
          )}

          {trackingScope === 'TRUCKS' && (
            <>
              <button
                type="button"
                onClick={loadTrips}
                className="px-3.5 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-xs inline-flex items-center gap-1.5 border border-gray-200 transition cursor-pointer active:scale-95"
                title="Refresh GPS telemetry"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowAssignModal(true)}
                  className="px-4 py-2 rounded-xl bg-[#FC8019] hover:bg-[#ea700c] text-white font-black text-xs inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-95"
                >
                  <Plus size={16} strokeWidth={2.5} /> Assign &amp; Dispatch Truck
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {isAdmin && trackingScope === 'EMPLOYEES' ? (
        <EmployeeFieldTrackingPanel onNotify={onNotify} />
      ) : (
        <>

      {/* Crisp White KPI Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-2xl bg-white border border-gray-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-gray-600">
            <span>Active Trips</span>
            <Truck size={16} className="text-[#0C831F]" />
          </div>
          <div className="text-2xl font-black text-gray-900 mt-2 font-mono">{totalActive}</div>
          <div className="text-[10px] text-gray-400 font-bold uppercase mt-1">Allotted Consignments</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-emerald-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-[#0C831F]">
            <span>Live GPS Active</span>
            <Navigation size={16} className="text-[#0C831F]" />
          </div>
          <div className="text-2xl font-black text-[#0C831F] mt-2 font-mono">{liveGpsCount}</div>
          <div className="text-[10px] text-emerald-700 font-bold uppercase mt-1">Driver Started &amp; Moving</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-orange-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-[#FC8019]">
            <span>Awaiting Start</span>
            <Clock size={16} className="text-[#FC8019]" />
          </div>
          <div className="text-2xl font-black text-[#EA580C] mt-2 font-mono">{assignedCount}</div>
          <div className="text-[10px] text-orange-600 font-bold uppercase mt-1">Driver Start Pending</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-blue-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-bold text-blue-800">
            <span>Arrived at Hub</span>
            <MapPin size={16} className="text-blue-600" />
          </div>
          <div className="text-2xl font-black text-blue-900 mt-2 font-mono">{arrivedCount}</div>
          <div className="text-[10px] text-blue-600 font-bold uppercase mt-1">Reached Destination</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white border border-gray-200 shadow-2xs flex flex-col justify-between col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs font-bold text-gray-600">
            <span>Completed</span>
            <CheckCircle2 size={16} className="text-[#0C831F]" />
          </div>
          <div className="text-2xl font-black text-gray-900 mt-2 font-mono">{completedToday}</div>
          <div className="text-[10px] text-gray-500 font-bold uppercase mt-1">Verified Deliveries</div>
        </div>
      </div>

      {/* Main Swiggy-Style Daylight Map & Fleet Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Above-Map Multi-Vehicle Indicator + Single Daylight Mapbox Map (8 cols) */}
        <div className="lg:col-span-8 flex flex-col gap-3">
          {trips.length > 0 && (() => {
            const activeMapTripId = selectedTripId || trips[0]?.id || null;
            const otherVehiclesCount = Math.max(0, trips.length - 1);
            return (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-2xs p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${otherVehiclesCount > 0 ? 'bg-[#FC8019]' : 'bg-[#0C831F]'} animate-pulse`} />
                    <span className="text-xs font-black text-gray-900">
                      {trips.length === 1
                        ? '1 Active Vehicle on Map'
                        : `${trips.length} Active Vehicles Available — Switch Vehicle Below`}
                    </span>
                    {otherVehiclesCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-300 text-[#FC8019] text-[10px] font-black">
                        +{otherVehiclesCount} Another {otherVehiclesCount === 1 ? 'Vehicle' : 'Vehicles'} — Tap to Check
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-gray-500 font-semibold">
                    Single Map View • Tap any vehicle to inspect route
                  </span>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                  {trips.map((t: any) => {
                    const isFocused = t.id === activeMapTripId;
                    const pingMeta = getPingFreshness(t.lastPingAt);
                    const isLive = t.status !== 'COMPLETED' && Boolean(t.lastPingAt) && !pingMeta.isStale;
                    const hasAnyPing = t.status !== 'COMPLETED' && Boolean(t.lastPingAt);
                    const poBadge = isEmployee ? t.tripNumber : (t.purchaseOrder?.poNumber || t.tripNumber);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => loadTripDrawer(t.id)}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer transition active:scale-95 ${
                          isFocused
                            ? 'bg-orange-50 border-[#FC8019] text-gray-900 ring-2 ring-orange-200 shadow-2xs'
                            : 'bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-700'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${isLive ? 'bg-[#0C831F] animate-ping' : hasAnyPing ? 'bg-amber-500' : 'bg-[#FC8019]'}`} />
                        <span className="font-mono font-black text-gray-900">{t.vehicleNumber}</span>
                        <span className="text-[10px] text-gray-500 font-mono">({poBadge})</span>
                        <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-black uppercase ${
                          isLive ? 'bg-emerald-100 text-[#0C831F]' : hasAnyPing ? 'bg-amber-100 text-amber-800' : 'bg-orange-100 text-[#FC8019]'
                        }`}>
                          {isLive ? 'Live' : hasAnyPing ? `Stale ${pingMeta.ageLabel}` : t.status.replace(/_/g, ' ')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <MapboxTruckMap
            trips={trips}
            selectedTripId={selectedTripId || trips[0]?.id || null}
            onSelectTrip={(id) => loadTripDrawer(id)}
            height="540px"
            showAllFleet={true}
          />
        </div>

        {/* Right Column: Active Trucks Directory & Filters (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex flex-col gap-3 h-[580px]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-gray-900 uppercase tracking-wide flex items-center gap-1.5">
              <Truck size={17} className="text-[#FC8019]" /> Dispatched Fleet ({filteredTrips.length})
            </h2>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search truck, driver, hub..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs focus:bg-white focus:border-[#FC8019] outline-none transition"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[11px] font-bold">
            {['ALL', 'IN_TRANSIT', 'LOADING', 'DELAYED', 'ARRIVED'].map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-2.5 py-1 rounded-full shrink-0 transition cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[#0C831F] text-white shadow-xs'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {tab === 'ALL' ? 'All' : tab === 'LOADING' ? 'Awaiting Start' : tab.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            {filteredTrips.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-xs">
                No active truck consignments match the selected filter.
              </div>
            ) : (
              filteredTrips.map((t) => {
                const isSelected = t.id === selectedTripId;
                const hasLiveGps =
                  Boolean(t.lastPingAt) ||
                  ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(t.status);
                const hasStarted = ['IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(t.status);
                const originDisplay =
                  hasLiveGps
                    ? t.originName && t.originName !== 'Driver Start Point'
                      ? t.originName
                      : 'Driver GPS'
                    : 'Awaiting Start';
                const apkMeta = getApkStatusMeta(t);
                return (
                  <div
                    key={t.id}
                    onClick={() => loadTripDrawer(t.id)}
                    className={`p-3 rounded-xl border transition cursor-pointer flex flex-col gap-2 ${
                      isSelected
                        ? 'border-[#FC8019] bg-orange-50/50 ring-2 ring-orange-200 shadow-xs'
                        : 'border-gray-200 hover:border-orange-300 hover:bg-gray-50/70 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          hasStarted ? 'bg-[#0C831F]/10 text-[#0C831F]' : 'bg-orange-50 text-[#FC8019]'
                        }`}>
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

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isAdmin && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border inline-flex items-center gap-1 ${apkMeta.badgeClass}`}
                            title={apkMeta.subtitle}
                          >
                            {apkMeta.state === 'ACTIVE' ? (
                              <ShieldCheck size={10} />
                            ) : apkMeta.state === 'DOWNLOADED' ? (
                              <Download size={10} />
                            ) : (
                              <Smartphone size={10} />
                            )}
                            {apkMeta.shortLabel}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider shrink-0 ${
                            t.status === 'IN_TRANSIT'
                              ? 'bg-emerald-100 text-[#0C831F] border border-emerald-300'
                              : t.status === 'ARRIVED'
                              ? 'bg-blue-100 text-blue-800 border border-blue-300'
                              : t.condition === 'DELAYED_GPS'
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-orange-50 text-[#FC8019] border border-orange-200'
                          }`}
                        >
                          {t.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-gray-700 bg-gray-50 px-2.5 py-1.5 rounded-lg">
                      <span className="truncate font-semibold">
                        {originDisplay} ➔ {t.destName}
                      </span>
                      <span className="font-mono text-[#0C831F] font-black shrink-0 ml-1">
                        {hasLiveGps && t.remainingKm !== null && t.remainingKm !== undefined ? `${t.remainingKm} km` : '--'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10px] bg-emerald-50/60 border border-emerald-200/70 px-2.5 py-1 rounded-lg text-emerald-950">
                      <span className="flex items-center gap-1 font-semibold truncate">
                        <Package size={11} className="text-[#0C831F] shrink-0" />
                        {t.cargoSummary || 'Fresh Wholesale Produce'}
                      </span>
                      <span className="font-mono font-black text-[#0C831F] shrink-0">
                        {t.totalBoxes ? `${t.totalBoxes} Boxes` : '--'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-gray-500 pt-0.5 border-t border-gray-100">
                      <span className="flex items-center gap-1 font-bold text-gray-800">
                        <Gauge size={11} className="text-[#0C831F]" />
                        {hasLiveGps ? `${Math.round(Number(t.currentSpeed || 0))} km/h` : 'Not Started'}
                      </span>
                      <span className="flex items-center gap-1 font-mono text-gray-700 font-bold">
                        <MapPin size={11} className="text-[#FC8019]" />
                        {hasLiveGps && t.remainingKm !== null && t.remainingKm !== undefined
                          ? `${t.remainingKm} km${t.remainingMin ? ` • ${Math.floor(t.remainingMin / 60)}h ${t.remainingMin % 60}m` : ''}`
                          : 'Waiting GPS'}
                      </span>
                      <div className="flex items-center gap-2">
                        {isStrictAdmin && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteTripFromMap(t, e)}
                            disabled={deletingTripId === t.id}
                            className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition cursor-pointer disabled:opacity-40"
                            title="Delete from Live Maps (keeps ERP records)"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                        <span className="text-[#FC8019] font-extrabold flex items-center gap-0.5">
                          Inspect <ChevronRight size={12} />
                        </span>
                      </div>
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
        <div className="fixed inset-y-0 right-0 w-full sm:w-[460px] bg-white z-50 shadow-2xl border-l border-gray-200 flex flex-col font-['Manrope']">
          <div className="p-4 bg-white border-b border-gray-200 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#FC8019] shrink-0">
                <Truck size={22} />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-black text-gray-900 font-mono flex items-center gap-1.5">
                  {drawerTrip.vehicleNumber}
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-[#0C831F] border border-emerald-200">
                    {drawerTrip.tripNumber}
                  </span>
                </h3>
                <p className="text-xs text-gray-500 truncate">
                  {drawerTrip.lastPingAt || ['ACCEPTED', 'VEHICLE_CONFIRMED', 'LOADING', 'IN_TRANSIT', 'DELAYED', 'ARRIVED', 'COMPLETED'].includes(drawerTrip.status)
                    ? drawerTrip.originName && drawerTrip.originName !== 'Driver Start Point'
                      ? drawerTrip.originName
                      : 'Driver GPS Location'
                    : 'Waiting Driver Start'}{' '}
                  ➔ {drawerTrip.destName}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {isStrictAdmin && (
                <button
                  type="button"
                  onClick={() => handleDeleteTripFromMap(drawerTrip)}
                  disabled={deletingTripId === drawerTrip.id}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-40"
                  title="Remove this trip from Live Maps (ERP records remain safe)"
                >
                  <Trash2 size={13} />
                  <span>{deletingTripId === drawerTrip.id ? 'Removing...' : 'Remove from Map'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDrawerTrip(null);
                  setSelectedTripId(null);
                }}
                className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-orange-50/60 border border-orange-200 space-y-2.5">
              {(() => {
                const pingInfo = getPingFreshness(drawerTrip.lastPingAt);
                return (
                  <>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-[10px] text-[#FC8019] font-black uppercase">Transit Status</div>
                        <div className="text-sm font-black text-gray-900 uppercase mt-0.5">
                          {drawerTrip.status.replace(/_/g, ' ')}
                        </div>
                      </div>
                      {drawerTrip.lastPingAt ? (
                        pingInfo.isStale ? (
                          <div className="text-[10px] text-rose-800 bg-rose-50 border border-rose-300 px-2 py-0.5 rounded-full font-bold">
                            GPS Offline ({pingInfo.ageLabel}) · {pingInfo.fullDateTime}
                          </div>
                        ) : (
                          <div className="text-[10px] text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full font-bold">
                            Live ping: {pingInfo.shortLabel} ({pingInfo.ageLabel})
                          </div>
                        )
                      ) : (
                        <div className="text-[10px] text-orange-700 font-semibold">
                          Waiting for Driver GPS
                        </div>
                      )}
                    </div>

                    {drawerTrip.lastPingAt && pingInfo.isStale && drawerTrip.status !== 'COMPLETED' && (
                      <div className="p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] text-amber-950 font-semibold">
                        Signal paused on driver phone since {pingInfo.fullDateTime}. Ask the driver to open the SAFAL Driver App (or tap Sync Now) so background GPS resumes.
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div className="p-2 rounded-lg bg-white border border-orange-200/80">
                        <div className="text-[9px] text-gray-500 font-bold uppercase">Live Speed</div>
                        <div className="text-sm font-mono font-black text-gray-900 mt-0.5">
                          {drawerTrip.lastPingAt ? `${Math.round(Number(drawerTrip.currentSpeed || 0))} km/h` : '--'}
                        </div>
                        <div className="text-[9px] text-gray-500 font-semibold">
                          {pingInfo.isStale && drawerTrip.lastPingAt
                            ? 'Last known speed'
                            : Number(drawerTrip.currentSpeed || 0) >= 5
                            ? 'Moving'
                            : drawerTrip.lastPingAt
                            ? 'Stationary'
                            : 'Idle'}
                        </div>
                      </div>

                      <div className="p-2 rounded-lg bg-white border border-emerald-200">
                        <div className="text-[9px] text-gray-500 font-bold uppercase">Distance Left</div>
                        <div className="text-sm font-mono font-black text-[#0C831F] mt-0.5">
                          {drawerTrip.lastPingAt && drawerTrip.remainingKm !== undefined && drawerTrip.remainingKm !== null
                            ? `${drawerTrip.remainingKm} km`
                            : '--'}
                        </div>
                        <div className="text-[9px] text-emerald-700 font-semibold truncate">
                          To {drawerTrip.destName}
                        </div>
                      </div>

                      <div className="p-2 rounded-lg bg-white border border-amber-200">
                        <div className="text-[9px] text-gray-500 font-bold uppercase">Live ETA</div>
                        <div className="text-sm font-mono font-black text-[#EA580C] mt-0.5">
                          {drawerTrip.lastPingAt && drawerTrip.remainingMin !== undefined && drawerTrip.remainingMin !== null
                            ? drawerTrip.remainingMin === 0
                              ? 'Arrived'
                              : `~${Math.floor(drawerTrip.remainingMin / 60)}h ${drawerTrip.remainingMin % 60}m`
                            : '--'}
                        </div>
                        <div className="text-[9px] text-amber-800 font-semibold">
                          {Number(drawerTrip.currentSpeed || 0) >= 5
                            ? `@ ${Math.round(Number(drawerTrip.currentSpeed))} km/h`
                            : 'Est. @ 45 km/h'}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-2.5">
              {isAdmin && (() => {
                const drawerApk = getApkStatusMeta(drawerTrip);
                return (
                  <div className={`p-2.5 rounded-xl border flex items-start justify-between gap-2 ${drawerApk.badgeClass}`}>
                    <div className="flex items-start gap-2 min-w-0">
                      <div className="mt-0.5 shrink-0">
                        {drawerApk.state === 'ACTIVE' ? (
                          <ShieldCheck size={15} />
                        ) : drawerApk.state === 'DOWNLOADED' ? (
                          <Download size={15} />
                        ) : (
                          <Smartphone size={15} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-black leading-tight">{drawerApk.title}</div>
                        <div className="text-[10px] opacity-90 mt-0.5 leading-snug">{drawerApk.subtitle}</div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className={`flex items-center justify-between text-xs ${isAdmin ? 'border-b border-gray-200 pb-2' : ''}`}>
                <span className="font-bold text-gray-700">Driver Name &amp; Phone:</span>
                <span className="font-black text-gray-900 font-mono flex items-center gap-1">
                  <Phone size={12} className="text-[#0C831F]" />
                  {drawerTrip.driverName} ({drawerTrip.driverPhone})
                </span>
              </div>

              {isAdmin && (
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
                    Driver Mobile Live Tracking Link (No login required)
                  </label>
                  {drawerTrip.trackingTokens?.[0]?.token ? (
                    <div className="flex flex-col gap-2">
                      <div className="p-2 rounded-lg bg-white border border-gray-300 font-mono text-[10px] text-gray-700 break-all select-all">
                        {buildDriverTrackingUrl(drawerTrip.trackingTokens[0].token)}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleCopyLink(drawerTrip.trackingTokens[0].token)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0C831F] hover:bg-[#096b19] text-white font-bold text-[11px] inline-flex items-center gap-1 shadow-xs cursor-pointer"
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
                              drawerTrip.tripNumber,
                              drawerTrip.originName,
                              drawerTrip.destName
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
                          title="Open Driver Page on this environment for testing"
                        >
                          <ExternalLink size={12} /> Open Test
                        </a>

                        <a
                          href="/downloads/safal-driver.apk"
                          download="safal-driver.apk"
                          className="px-2.5 py-1.5 rounded-lg bg-orange-50 hover:bg-orange-100 text-[#EA580C] border border-orange-200 font-bold text-[11px] inline-flex items-center gap-1"
                          title="Download SAFAL Driver Background GPS Android App (.apk)"
                        >
                          <Truck size={12} /> Driver APK
                        </a>

                        <button
                          type="button"
                          onClick={() => handleRegenerateToken(drawerTrip.id)}
                          className="px-2 py-1 text-gray-500 hover:text-gray-900 font-semibold text-[10px] ml-auto underline cursor-pointer"
                        >
                          Regenerate
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <span className="text-gray-400 text-xs">No active driver tracking link</span>
                      <button
                        type="button"
                        onClick={() => handleRegenerateToken(drawerTrip.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#0C831F] text-white font-bold text-xs cursor-pointer"
                      >
                        Generate Link
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                  <Package size={14} className="text-[#0C831F]" /> Load &amp; Fruit Varieties
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 font-mono font-black text-[#0C831F] text-[11px]">
                  {drawerTrip.totalBoxes ? `${drawerTrip.totalBoxes} Total Boxes` : 'Produce Load'}
                </span>
              </div>
              {Array.isArray(drawerTrip.loadItems) && drawerTrip.loadItems.length > 0 ? (
                <div className="space-y-1">
                  {drawerTrip.loadItems.map((item: any, idx: number) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200/80 text-[11px]"
                    >
                      <span className="font-bold text-gray-900">
                        {item.fruitName}
                        {item.varietyGrade ? (
                          <span className="text-gray-500 font-semibold"> • {item.varietyGrade}</span>
                        ) : null}
                      </span>
                      <span className="font-mono font-black text-[#0C831F]">
                        {item.quantity} {item.unit || 'BOX'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-emerald-900 font-medium bg-white px-2.5 py-1.5 rounded-lg border border-emerald-200/80">
                  {drawerTrip.cargoSummary || 'Fresh Wholesale Fruits'}
                </div>
              )}
            </div>

            {!isEmployee && (
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
                {drawerTrip.purchaseOrder ? (
                  <>
                    <div className="font-bold text-gray-800 flex items-center justify-between gap-2">
                      <span>Linked Purchase Order</span>
                      <span className="font-mono text-[#0C831F] font-black">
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
                  </>
                ) : (
                  <div className="text-[11px] text-gray-600 font-semibold">
                    Standalone Live Trip (Not yet linked to a Purchase Order)
                  </div>
                )}

                {user?.role === 'ADMIN' && (
                  <div className="pt-1 border-t border-gray-200/80 space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        const candidates = purchaseOrders.filter(
                          (po) =>
                            po.id !== drawerTrip.purchaseOrderId &&
                            po.status !== 'CANCELLED' &&
                            !String(po.poNumber || '').startsWith('CD/')
                        );
                        setShowDrawerShift((prev) => !prev);
                        if (candidates.length > 0 && !drawerShiftPoId) {
                          setDrawerShiftPoId(candidates[0].id);
                        }
                      }}
                      className="w-full py-1.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-300 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      <ArrowRightLeft size={13} />
                      {drawerTrip.purchaseOrder ? 'Shift Vehicle & Live Trip to Another PO' : 'Link / Shift Live Trip to PO'}
                    </button>

                    {showDrawerShift && (
                      <div className="p-2.5 bg-white border border-indigo-200 rounded-lg space-y-2">
                        <select
                          value={drawerShiftPoId}
                          onChange={(e) => setDrawerShiftPoId(e.target.value)}
                          className="w-full h-8 px-2 border border-indigo-300 rounded text-[11px] font-bold text-gray-900"
                        >
                          <option value="">-- Select Target PO --</option>
                          {purchaseOrders
                            .filter(
                              (po) =>
                                po.id !== drawerTrip.purchaseOrderId &&
                                po.status !== 'CANCELLED' &&
                                !String(po.poNumber || '').startsWith('CD/')
                            )
                            .map((po) => (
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
                              if (res?.truckTrip) {
                                const full = await api.getTruckTripById(drawerTrip.id).catch(() => null);
                                if (full) setDrawerTrip(full);
                              }
                            } catch (err: any) {
                              onNotify(err.message || 'Failed to shift trip');
                            } finally {
                              setShiftingTrip(false);
                            }
                          }}
                          className="w-full py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded text-[11px] font-bold cursor-pointer"
                        >
                          {shiftingTrip ? 'Shifting...' : 'Confirm Shift to Selected PO'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <h4 className="font-bold text-gray-900 uppercase text-[11px] mb-2 flex items-center gap-1">
                <Clock size={13} className="text-[#0C831F]" /> Milestone Audit Trail
              </h4>
              <div className="space-y-2 border-l-2 border-emerald-300 pl-3 ml-1.5">
                {drawerTrip.milestones?.length === 0 ? (
                  <div className="text-gray-400 text-xs">No milestones recorded yet.</div>
                ) : (
                  drawerTrip.milestones?.map((m: any) => (
                    <div key={m.id} className="relative">
                      <div className="absolute -left-[19px] top-1 w-2.5 h-2.5 rounded-full bg-[#0C831F] border border-white"></div>
                      <div className="font-bold text-gray-900">{m.title}</div>
                      <div className="text-[10px] text-gray-500">{m.description}</div>
                      <div className="text-[9px] text-[#0C831F] font-mono">
                        {new Date(m.recordedAt).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {drawerTrip.deliveryProofs && drawerTrip.deliveryProofs.length > 0 && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between font-bold text-emerald-950">
                  <span className="flex items-center gap-1.5">
                    <Camera size={14} /> Uploaded Delivery Proofs
                  </span>
                  {drawerTrip.deliveryProofs[0].verified ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#0C831F] font-bold text-[10px]">
                      Verified ✓
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-orange-100 text-[#FC8019] font-bold text-[10px]">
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
                      className="w-16 h-16 rounded-lg overflow-hidden border border-emerald-300 shrink-0 block"
                    >
                      <img src={u} alt={`Proof ${idx + 1}`} className="w-full h-full object-cover" />
                    </a>
                  ))}
                  {drawerTrip.deliveryProofs[0].weighmentSlipUrl && (
                    <a
                      href={drawerTrip.deliveryProofs[0].weighmentSlipUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-16 h-16 rounded-lg bg-white border border-emerald-300 shrink-0 flex flex-col items-center justify-center text-[#0C831F] text-[10px] font-bold p-1 text-center"
                    >
                      <FileText size={16} /> Weighment Slip
                    </a>
                  )}
                </div>

                {isAdmin && !drawerTrip.deliveryProofs[0].verified && (
                  <button
                    type="button"
                    onClick={() => handleVerifyDelivery(drawerTrip.id, drawerTrip.deliveryProofs[0].id)}
                    className="w-full py-2 rounded-xl bg-[#0C831F] hover:bg-[#096b19] text-white font-bold text-xs shadow-xs transition cursor-pointer"
                  >
                    Verify Proof &amp; Mark Consignment Completed
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Assign & Dispatch New Truck — NO pre-suggested locations! */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateTrip}
            className="max-w-2xl w-full bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
          >
            <div className="p-4 bg-white border-b border-gray-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#FC8019] flex items-center justify-center">
                  <Truck size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-gray-900">Allot Vehicle &amp; Dispatch Driver Link</h3>
                  <p className="text-[11px] text-gray-500">Route starts automatically from the driver&apos;s phone GPS once they tap Start Trip</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAssignModal(false)}
                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  Link Existing Purchase Order (Optional)
                </label>
                <select
                  value={selectedPOId}
                  onChange={(e) => handleSelectPO(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-gray-300 bg-white text-xs outline-none focus:border-[#FC8019]"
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Vehicle Registration Number *</label>
                  <input
                    type="text"
                    required
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="Enter vehicle plate"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs font-mono font-bold uppercase outline-none focus:border-[#FC8019]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">Driver Full Name *</label>
                  <input
                    type="text"
                    required
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="Enter driver name"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs outline-none focus:border-[#FC8019]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">Driver Mobile Phone *</label>
                  <input
                    type="tel"
                    required
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    placeholder="Enter 10-digit mobile"
                    className="w-full p-2.5 rounded-xl border border-gray-300 text-xs font-mono outline-none focus:border-[#FC8019]"
                  />
                </div>
              </div>

              {/* Clean Mapbox Search — ZERO hardcoded cities */}
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-3">
                <div className="text-xs font-black text-gray-800 uppercase tracking-wide flex items-center gap-1.5">
                  <Navigation size={13} className="text-[#FC8019]" /> Destination &amp; Start Location
                </div>

                {coordsValidationError && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold flex items-start gap-2">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    {coordsValidationError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Destination (Pick from 8 Official SAFAL Hubs or Mapbox Search) */}
                  <div className="relative">
                    <label className="block font-bold text-gray-800 mb-1 flex items-center gap-1 text-xs">
                      <MapPin size={13} className="text-[#FC8019]" /> Destination Hub *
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
                        } else {
                          setDestName('');
                          setDestAddress('');
                          setDestLat('');
                          setDestLng('');
                        }
                      }}
                      className="w-full p-2 rounded-lg border border-gray-300 bg-white text-xs font-bold text-gray-800 outline-none focus:border-[#FC8019] mb-1.5"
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
                      placeholder="Or search custom destination..."
                      className="w-full p-2 rounded-lg border border-gray-300 bg-white text-xs outline-none focus:border-[#FC8019]"
                    />
                    {activeGeoTarget === 'dest' && geoResults.length > 0 && (
                      <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-44 overflow-y-auto divide-y divide-gray-100">
                        {geoResults.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectGeoSuggestion(item)}
                            className="w-full text-left px-3 py-2 hover:bg-orange-50 text-xs cursor-pointer"
                          >
                            <div className="font-bold text-gray-900">{item.name}</div>
                            <div className="text-[10px] text-gray-500 truncate">{item.placeName}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {destLat !== '' && destLng !== '' ? (
                      <div className="text-[10px] text-[#0C831F] font-mono mt-1 font-bold">
                        ✓ Exact Hub Pin: {Number(destLat).toFixed(5)}, {Number(destLng).toFixed(5)}
                      </div>
                    ) : (
                      <div className="text-[10px] text-orange-600 font-semibold mt-1">
                        Select a hub above or search destination
                      </div>
                    )}
                  </div>

                  {/* Origin (Optional — automatically captured when driver starts trip) */}
                  <div className="relative">
                    <label className="block font-bold text-gray-800 mb-1 flex items-center gap-1 text-xs">
                      <MapPin size={13} className="text-[#0C831F]" /> Origin (Optional — Captured at Driver Start)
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
                      className="w-full p-2 rounded-lg border border-gray-300 bg-white text-xs outline-none focus:border-[#0C831F]"
                    />
                    {activeGeoTarget === 'origin' && geoResults.length > 0 && (
                      <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-44 overflow-y-auto divide-y divide-gray-100">
                        {geoResults.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectGeoSuggestion(item)}
                            className="w-full text-left px-3 py-2 hover:bg-emerald-50 text-xs cursor-pointer"
                          >
                            <div className="font-bold text-gray-900">{item.name}</div>
                            <div className="text-[10px] text-gray-500 truncate">{item.placeName}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {geoSearching && (
                      <div className="text-[10px] text-[#0C831F] font-semibold mt-1 flex items-center gap-1">
                        <RefreshCw size={10} className="animate-spin" /> Searching Mapbox...
                      </div>
                    )}
                    {originLat !== '' && originLng !== '' ? (
                      <div className="text-[10px] text-[#0C831F] font-mono mt-1 font-bold">
                        ✓ {Number(originLat).toFixed(4)}, {Number(originLng).toFixed(4)}
                      </div>
                    ) : (
                      <div className="text-[10px] text-gray-500 mt-1">
                        Route will start from Driver&apos;s exact phone GPS when trip begins.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {previewDistanceKm !== null && originLat !== '' && destLat !== '' && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs text-emerald-950">
                  <span className="font-bold flex items-center gap-1.5">
                    <Navigation size={14} className="text-[#0C831F]" />
                    Mapbox Highway Route Estimate:
                  </span>
                  <span className="font-mono font-black text-[#0C831F]">
                    {previewDistanceKm} km • Est. {Math.floor((previewDurationMin || 0) / 60)}h {(previewDurationMin || 0) % 60}m
                  </span>
                </div>
              )}

              <div>
                <label className="block font-bold text-gray-700 mb-1 text-xs">Cargo Produce &amp; Box Count</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={cargoSummary}
                    onChange={(e) => setCargoSummary(e.target.value)}
                    placeholder="Cargo produce description"
                    className="p-2 rounded-lg border border-gray-300 text-xs outline-none focus:border-[#FC8019]"
                  />
                  <input
                    type="number"
                    value={totalBoxes}
                    onChange={(e) => setTotalBoxes(e.target.value)}
                    placeholder="Total boxes"
                    className="p-2 rounded-lg border border-gray-300 text-xs outline-none focus:border-[#FC8019]"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200 text-[11px] text-gray-800">
                <div className="font-black mb-1 flex items-center gap-1.5 text-[#FC8019]">
                  <Navigation size={12} /> Exact Live Workflow:
                </div>
                <ul className="space-y-0.5 ml-4 list-disc text-gray-700">
                  <li>Trip is created as <strong>ASSIGNED</strong> with no fake map route or fake GPS</li>
                  <li>Send the generated tracking link to the driver via WhatsApp</li>
                  <li>Driver allows GPS and taps <strong>START TRIP</strong> on their mobile</li>
                  <li>Map automatically draws road route from driver&apos;s exact start location to destination</li>
                </ul>
              </div>
            </div>

            <div className="p-4 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => { setShowAssignModal(false); setCoordsValidationError(''); }}
                className="px-4 py-2.5 rounded-xl border border-gray-300 hover:bg-gray-100 text-gray-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingTrip || destLat === '' || destLng === ''}
                className="px-5 py-2.5 rounded-xl bg-[#FC8019] hover:bg-[#ea700c] text-white font-black text-xs shadow-md transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submittingTrip ? 'Allotting & Generating Link...' : 'Allot Vehicle & Generate Driver Link'}
              </button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </div>
  );
};
