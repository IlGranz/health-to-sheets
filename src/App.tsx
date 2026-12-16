// One screen with three pages under a floating tab bar. Sincronizza: where the Sheet stands, the
// Sincronizza button and a short status of what the sync depends on. Impostazioni: Health Connect
// permissions, the automatic sync, the battery and the Sheet link. Diagnosi: one day's raw records
// per source app next to the total that goes into the Sheet, to find out where wrong numbers come from.
import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Clipboard from 'expo-clipboard';
import * as IntentLauncher from 'expo-intent-launcher';
import { StatusBar } from 'expo-status-bar';
import { RefreshCw, Settings2, Stethoscope } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { AppState, BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  QAbout, QBreathe, QButton, QCard, QField, QFloatingTabBar, QHapticTester, QLabel, QLoadingButton, QMascot, QMascotMotion, QNumber, QSkeleton, QSwitch, QTopBar, QUnfold, QuieteProvider, qEase, qFont,
  qTabBarSpace, qText, qTokens, qTopBarHeight, useQ, type QTabItem,
} from 'quiete';
import { motion } from '../assets/motion/motion';
import { addDays, dayLabel, localTime, today } from './lib/days';
import {
  TYPES, TYPE_LABEL, askPermissions, checkHealth, diagnose, openHealthConnectSettings, readRange,
  type Diagnosis, type HealthState,
} from './lib/health';
import {
  SheetError, forgetLink, loadLastSent, loadLastSync, loadLink, parseLink, saveLastSent, saveLastSync, saveLink, send, type LastSent, type Link,
} from './lib/sheet';
import { coverageText, sentText } from './lib/freshness';
import { setHapticsEnabled, useHapticsEnabled } from './lib/haptics';
import {
  AUTO_DAYS, START_HOUR, allowRetryNow, backgroundTasksAllowed, loadAutoStatus, startAutoSync, stopAutoSync, type AutoStatus,
} from './lib/autosync';
import { APP_THEME, C, ICON, R, S } from './lib/theme';

/** "lunedì 15 dicembre alle 04:12" from a stored local time ("2026-12-15 04:12"). */
const when = (t: string) => `${dayLabel(t.slice(0, 10))} alle ${t.slice(11, 16)}`;

/** First sync: the last 30 days. Then from two days before the last sync, so late data is fixed. */
const FIRST_DAYS = 30;
const OVERLAP_DAYS = 2;

/** How a part of the sync stands: fine, needs the owner's action, or failed. */
type Level = 'ok' | 'warn' | 'error';
const LEVEL_COLOR: Record<Level, string> = { ok: C.success, warn: C.warning, error: C.danger };

const TABS: QTabItem[] = [
  { label: 'Sincronizza', icon: (color, size) => <RefreshCw color={color} size={size} strokeWidth={ICON.stroke} /> },
  { label: 'Impostazioni', icon: (color, size) => <Settings2 color={color} size={size} strokeWidth={ICON.stroke} /> },
  { label: 'Diagnosi', icon: (color, size) => <Stethoscope color={color} size={size} strokeWidth={ICON.stroke} /> },
];

function Testo({ children, muted, danger, small }: { children: React.ReactNode; muted?: boolean; danger?: boolean; small?: boolean }) {
  return <Text style={[small ? qText.caption : qText.body, { color: danger ? C.danger : muted ? C.inkMuted : C.ink }]}>{children}</Text>;
}

/** A dot and a word in the level's color: "Tutto a posto", "Da sistemare", "Attiva". */
function Stato({ level, children }: { level: Level; children: string }) {
  const color = LEVEL_COLOR[level];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[2] }}>
      <View style={{ width: S[2], height: S[2], borderRadius: R.full, backgroundColor: color }} />
      <Text style={[qText.callout, qFont('700'), { color }]}>{children}</Text>
    </View>
  );
}

/** The dot of the Stato card. After a manual send that worked it beats once: a ring leaves it,
 *  grows to three times its size and fades (480 ms). Never on an error, while loading, after the
 *  automatic sync or when the app comes back: only `beat` changing makes it beat. Still with
 *  reduced motion. */
function PuntoStato({ level, beat }: { level: Level; beat: number }) {
  const { reduce } = useQ();
  const ring = useSharedValue(1);
  useEffect(() => {
    if (!beat || reduce) return;
    ring.value = 0;
    ring.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.quad) });
  }, [beat, reduce, ring]);
  const color = LEVEL_COLOR[level];
  const ringStyle = useAnimatedStyle(() => ({ opacity: ring.value >= 1 ? 0 : 0.9 * (1 - ring.value), transform: [{ scale: 1 + 2 * ring.value }] }));
  return (
    <View style={{ width: 10, height: 10 }}>
      <View style={{ width: 10, height: 10, borderRadius: R.full, backgroundColor: color }} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: R.full, borderWidth: 1, borderColor: color }, ringStyle]} />
    </View>
  );
}

/** A card heading with its status on the right. */
function Testata({ title, level, state }: { title: string; level?: Level; state?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: S[3] }}>
      <Text style={[qText.headline, { color: C.ink, flexShrink: 1 }]}>{title}</Text>
      {level && state ? <Stato level={level}>{state}</Stato> : null}
    </View>
  );
}

/** A part of a card that can appear, go or change height: it opens and closes with Quiete's Unfold,
 *  with the card's spacing inside it so that a hidden part takes no room. */
function Pezzo({ show, children }: { show: boolean; children: React.ReactNode }) {
  return <QUnfold show={show} style={{ paddingTop: S[3], gap: S[3] }}>{children}</QUnfold>;
}

/** Whether the page this is drawn in is the one in view (pages stay mounted): mascots move only then. */
const InPagina = createContext(true);

/** The idle heart: it breathes, blinks and bounces when tapped (frames), only while its page is in view. */
function CuoreVivo() {
  const inPagina = useContext(InPagina);
  return <View style={{ alignSelf: 'center' }}><QMascotMotion motion={motion} size={96} paused={!inPagina} tapHappy /></View>;
}

/** The heart of an empty or outcome state: decorative (the title says the state), 4:3, never
 *  cropped or tinted. `width` is the size in dp. */
function Cuore({ source, width, ratio = 4 / 3 }: { source: number; width: number; ratio?: number }) {
  const inPagina = useContext(InPagina);
  return <QMascot source={source} size={width} ratio={ratio} paused={!inPagina} style={{ alignSelf: 'center', maxWidth: '100%' }} />;
}const ART = {
  collega: require('../assets/empty/health-collega.png'),
  primaSync: require('../assets/empty/health-prima-sync.png'),
  primaRiuscita: require('../assets/empty/health-prima-riuscita.png'),
  erroreRete: require('../assets/empty/health-errore-rete.png'),
  diagnosi: require('../assets/empty/health-diagnosi.png'),
};

/** A short wait inside a card: the Breathe cloud with its line of text. */
function Attesa({ children }: { children: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[3] }}>
      <QBreathe size={56} label={children} />
      <Testo muted>{children}</Testo>
    </View>
  );
}

/** The Page move for tabs, the same one Gym and Meals get from Quiete's tab navigator: every page is
 *  its own scene with its own scroll, all kept mounted, and one position (the page index, animated
 *  over dur-slow with ease-soft) drives them all. A scene's progress is -1 left of the active page,
 *  0 on it, 1 right of it: it slides 24px toward the side of its tab and is gone by the halfway
 *  point, so the old page is out before the new one shows and nothing is rebuilt or re-measured.
 *  Reduced motion: a dur-quick fade, no slide. */
const PAGE_SHIFT = 24;
function Scena({ i, active, pos, reduce, children }: { i: number; active: boolean; pos: SharedValue<number>; reduce: boolean; children: React.ReactNode }) {
  const a = useAnimatedStyle(() => {
    const p = i - pos.value;
    const clamped = Math.max(-1, Math.min(1, p));
    const opacity = reduce ? Math.max(0, 1 - Math.abs(clamped)) : Math.max(0, 1 - Math.abs(clamped) * 2);
    return { opacity, transform: [{ translateX: reduce ? 0 : clamped * PAGE_SHIFT }] };
  });
  // Every scene fills the screen and the last one lies on top, so an inactive scene must let touches
  // through and stay out of the screen reader. This goes on the scene's own View: Android's
  // ScrollView ignores pointerEvents, and with it on the ScrollView the invisible Diagnosi page
  // took every tap meant for the other two.
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, a]}
      pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </Animated.View>
  );
}
/** `at`: where each page sits on the line the position moves along (by default its index). A page
 *  reached from another one, not from the tab bar, sits between them, so no third page shows on
 *  the way. */
function Pagine({ index, pages, insets, at }: { index: number; pages: React.ReactNode[]; insets: { top: number; bottom: number }; at?: number[] }) {
  const { reduce } = useQ();
  const place = (i: number) => at?.[i] ?? i;
  const pos = useSharedValue(place(index));
  useEffect(() => {
    pos.value = withTiming(place(index), reduce ? { duration: qTokens.duration.quick, easing: Easing.linear } : { duration: qTokens.duration.slow, easing: qEase.soft });
  }, [index, reduce, pos]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1 }}>
      {pages.map((page, i) => (
        <Scena key={i} i={place(i)} active={i === index} pos={pos} reduce={reduce}>
          <ScrollView
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ flexGrow: 1, paddingTop: qTopBarHeight(insets.top) + S[4], paddingBottom: qTabBarSpace(insets.bottom), paddingHorizontal: S[4], gap: S[5] }}
          >
            <InPagina.Provider value={i === index}>{page}</InPagina.Provider>
          </ScrollView>
        </Scena>
      ))}
    </View>
  );
}

/** One line of the status summary: what it is on the left, how it stands on the right. */
function Riga({ label, level, state }: { label: string; level: Level; state: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: S[3], paddingTop: S[3], borderTopWidth: 1, borderTopColor: C.line }}>
      <Text style={[qText.body, { color: C.ink, flexShrink: 1 }]}>{label}</Text>
      <Text style={[qText.callout, qFont('700'), { color: LEVEL_COLOR[level] }]}>{state}</Text>
    </View>
  );
}

// The date the Sheet covers is the data of the page: 28/800 with tabular figures (step 15).
const DATA = { ...qText.title1, ...qFont('800'), fontVariant: ['tabular-nums' as const] };

// Informazioni, from Impostazioni. Scene "Spalla a spalla": the heart's happy bounce, then Sassolino.
const ABOUT_ART = {
  idle: motion.idle.frames[0],
  pose: require('../assets/poses/heart-happy.png'),
  pebble: require('../assets/poses/pebble-idle.png'),
  happy: motion.happy,
};
const INFO = 3; // the page after the three tabs, opened from Impostazioni

function Schermata() {
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(0);
  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<LastSent | null>(null);
  const [loaded, setLoaded] = useState(false); // the stored dates are read: until then no date is shown, so none fades in at start
  const [details, setDetails] = useState(false); // the technical status rows, when everything is fine
  const hapticsOn = useHapticsEnabled();
  const [progress, setProgress] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<'unreachable' | null>(null); // the manual sync's last failure, only "Foglio non raggiungibile"
  const [firstDone, setFirstDone] = useState(false); // the first successful send, shown for a few seconds
  const [beat, setBeat] = useState(0); // counts the manual sends that worked: the Stato dot beats once for each
  const [day, setDay] = useState(today());
  const [diag, setDiag] = useState<Diagnosis[] | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [auto, setAuto] = useState<AutoStatus | null>(null);
  const [batteryOptimized, setBatteryOptimized] = useState<boolean | null>(null);
  const [tasksAllowed, setTasksAllowed] = useState(true);
  const [samsungHelp, setSamsungHelp] = useState(false);

  /** What can change outside the app: the automatic sync's outcome and the battery setting. */
  const refreshAuto = useCallback(() => {
    allowRetryNow().catch(() => undefined).then(loadAutoStatus).then(setAuto);
    Promise.all([loadLastSync(), loadLastSent()]).then(([l, t]) => { setLastSync(l); setLastSent(t); setLoaded(true); }, () => setLoaded(true));
    Battery.isBatteryOptimizationEnabledAsync().then(setBatteryOptimized, () => setBatteryOptimized(null));
    backgroundTasksAllowed().then(setTasksAllowed, () => setTasksAllowed(true));
  }, []);

  /** Health Connect's state and permissions. Read again whenever the app comes back to the front: the
   *  owner may have changed the permissions in Health Connect's own settings meanwhile. */
  const refreshHealth = useCallback(() => {
    checkHealth().then(
      (h) => { setHealth(h); setHealthError(null); },
      (e) => setHealthError(`Errore di Health Connect: ${String((e as Error)?.message ?? e)}`),
    );
  }, []);

  useEffect(() => {
    refreshHealth();
    loadLink().then((l) => {
      setLink(l);
      if (l) startAutoSync().catch(() => undefined);
    });
    refreshAuto();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { refreshHealth(); refreshAuto(); }
    });
    return () => sub.remove();
  }, [refreshAuto, refreshHealth]);

  const granted = health?.available ? health.granted : new Set<never>();
  const missing = TYPES.filter((t) => !granted.has(t));
  const backgroundMissing = !!health?.available && health.backgroundAvailable && !health.backgroundGranted;

  const permessi = async () => {
    if (!health?.available) return;
    try {
      const g = await askPermissions(health.historyAvailable, health.backgroundAvailable);
      setHealth({ ...health, ...g });
    } catch (e) {
      setHealthError(`Non sono riuscito a chiedere i permessi: ${String((e as Error)?.message ?? e)}`);
    }
  };

  const collega = async (text: string) => {
    const l = parseLink(text);
    if (!l) { setLinkError('Questo non è il link del Foglio: copialo di nuovo dal registro di impostaCodice.'); return; }
    await saveLink(l);
    setLink(l);
    await startAutoSync().catch(() => undefined);
    setLinkText('');
    setLinkError(null);
  };

  const incolla = async () => {
    const t = await Clipboard.getStringAsync().catch(() => '');
    if (!t) { setLinkError('Negli appunti non c\'è niente: copia prima il link.'); return; }
    setLinkText(t);
    await collega(t);
  };

  const scollega = async () => {
    await forgetLink();
    await stopAutoSync().catch(() => undefined);
    setLink(null);
    setLastSync(null);
    setLastSent(null);
    setAuto(null);
  };

  const sincronizza = async () => {
    if (!link) throw new Error('Collega prima il Foglio.');
    if (!granted.size) throw new Error('Dai prima i permessi di Health Connect.');
    setSyncError(null);
    const first = !lastSync;
    const to = today();
    const from = lastSync ? addDays(lastSync, -OVERLAP_DAYS) : addDays(to, -(FIRST_DAYS - 1));
    try {
      const { days, nights } = await readRange(from, to, granted, (n, of) => setProgress(`Leggo il giorno ${n} di ${of}…`));
      setProgress('Scrivo nel Foglio…');
      const r = await send(link, days, nights);
      await saveLastSync(to);
      const sent: LastSent = { at: localTime(new Date()), how: 'manual' };
      await saveLastSent(sent);
      setLastSync(to);
      setLastSent(sent);
      setProgress(`Scritti ${r.days} giorni e ${r.nights} notti.`);
      setBeat((n) => n + 1);
      if (first) {
        setFirstDone(true);
        setTimeout(() => setFirstDone(false), 6000);
      }
    } catch (e) {
      setProgress(null);
      if (e instanceof SheetError && e.kind === 'unreachable') setSyncError('unreachable');
      throw new Error(e instanceof SheetError ? e.message : `Lettura non riuscita: ${String((e as Error)?.message ?? e)}`);
    }
  };

  const pkg = Application.applicationId ?? '';
  const escludiBatteria = async () => {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, { data: `package:${pkg}` })
      .catch(() => IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    refreshAuto();
  };
  const impostazioniApp = () =>
    IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, { data: `package:${pkg}` })
      .catch(() => undefined);

  const last = auto?.last;
  const autoOff = !link || (health?.available && (!health.backgroundAvailable || !health.backgroundGranted)) || !tasksAllowed;

  const leggiGiorno = async (key: string) => {
    setDay(key);
    setDiagBusy(true);
    setDiagError(null);
    try {
      setDiag(await diagnose(key, granted));
    } catch (e) {
      setDiag(null);
      setDiagError(`Lettura non riuscita: ${String((e as Error)?.message ?? e)}`);
    } finally {
      setDiagBusy(false);
    }
  };

  // How each part stands, for the status words and the summary on the first page.
  const healthLevel: Level | null = !health && !healthError ? null
    : healthError || !health?.available ? 'error'
    : missing.length || backgroundMissing ? 'warn' : 'ok';
  const healthState = healthLevel === 'ok' ? 'Tutto consentito' : healthLevel === 'warn' ? 'Mancano permessi' : 'Non disponibile';
  const autoLevel: Level = autoOff ? 'warn' : last && !last.ok ? 'error' : 'ok';
  const autoState = autoOff ? 'Spenta' : last && !last.ok ? 'Non riuscita' : 'Attiva';
  const batteryLevel: Level | null = batteryOptimized === null ? null : batteryOptimized ? 'warn' : 'ok';
  const batteryState = batteryOptimized ? 'Ottimizzata' : 'Senza limiti';
  const levels = [link ? 'ok' : 'warn', healthLevel, autoLevel, batteryLevel].filter((l): l is Level => !!l);
  const overall: Level = levels.includes('error') ? 'error' : levels.includes('warn') ? 'warn' : 'ok';
  const overallState = overall === 'ok' ? 'Configurazione a posto' : overall === 'warn' ? 'Da sistemare' : 'Da controllare';

  // Illustrated states of the first page. The heart only replaces the warning when the missing
  // Sheet is the only one; any other problem keeps its usual words.
  const autoOffOther = !!(health?.available && (!health.backgroundAvailable || !health.backgroundGranted)) || !tasksAllowed;
  const soloCollega = !link && healthLevel === 'ok' && batteryLevel === 'ok' && !autoOffOther;
  const primaRiuscita = !!link && firstDone && !syncError;
  const foglioPronto = !!link && !lastSync && overall === 'ok' && !progress && !syncError && !firstDone;
  const reteKo = !!link && syncError === 'unreachable';

  // The headline: how far the Sheet is covered. Before the first sync, or while the dates load, a plain title.
  const copertura = link && loaded && lastSync && !reteKo ? coverageText(lastSync, today()) : null;
  const titoloOk = !!link && !lastSync && overall === 'ok';
  // With everything working the technical rows fold into one quiet line.
  const quieto = overall === 'ok' && !!link;

  const vai = (i: number) => {
    setPage(i);
  };

  // Informazioni is a page under Impostazioni: back (the arrow or Android's back) returns there.
  useEffect(() => {
    if (page !== INFO) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setPage(1); return true; });
    return () => sub.remove();
  }, [page]);

  const sincronizzaPage = (
    <>
      <QCard>
        <Pezzo show={foglioPronto}><Cuore source={ART.primaSync} width={148} /></Pezzo>
        <Pezzo show={primaRiuscita}><Cuore source={ART.primaRiuscita} width={144} /></Pezzo>
        <Pezzo show={reteKo}><Cuore source={ART.erroreRete} width={144} /></Pezzo>
        <QLabel>Foglio Google</QLabel>
        <QUnfold show={!soloCollega && !copertura} style={{ paddingTop: S[1] }}>
          <Text style={[qText.title1, { color: reteKo ? C.danger : titoloOk ? C.ink : LEVEL_COLOR[overall] }]}>
            {reteKo ? 'Foglio non raggiungibile' : titoloOk ? 'Foglio collegato' : overallState}
          </Text>
        </QUnfold>
        {/* The date the Sheet covers is the headline. It is drawn only once the stored dates are read, and
            fades only when a successful sync changes it. */}
        <QUnfold show={!!copertura} style={{ paddingTop: S[1] }}>
          {copertura ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' }} accessible accessibilityLabel={`Dati fino ${copertura}`}>
              <Text style={[DATA, { color: C.ink }]}>Dati fino </Text>
              <QNumber value={copertura} mode="fade" style={DATA} color={C.ink} />
            </View>
          ) : null}
        </QUnfold>
        <QUnfold show={soloCollega} style={{ paddingTop: S[1] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[3] }}>
            <Cuore source={ART.collega} width={110} />
            <Text style={[qText.title1, { color: C.ink, flexShrink: 1 }]}>Collega il Foglio</Text>
          </View>
        </QUnfold>
        {/* A warning or an error stays in front, in its color; a working setup says nothing here. */}
        <Pezzo show={!!copertura && overall !== 'ok'}>
          <Text style={[qText.callout, qFont('700'), { color: LEVEL_COLOR[overall] }]}>{overallState}</Text>
        </Pezzo>
        <Pezzo show={!!link && loaded && !lastSync}>
          <Testo muted small>{`Mai sincronizzato. La prima volta manda gli ultimi ${FIRST_DAYS} giorni.`}</Testo>
        </Pezzo>
        <Pezzo show={!!link && !!lastSent}>
          {lastSent ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' }} accessible accessibilityLabel={`Ultimo invio: ${sentText(lastSent, today())}`}>
              <Text style={[qText.caption, { color: C.inkMuted }]}>Ultimo invio: </Text>
              <QNumber value={sentText(lastSent, today())} mode="fade" style={qText.caption} color={C.inkMuted} />
            </View>
          ) : null}
        </Pezzo>
        <Pezzo show={!!link && !!last && !last.ok}>
          <Testo danger>{last && !last.ok ? `Automatica non riuscita ${when(last.at)}. ${last.reason}` : ''}</Testo>
        </Pezzo>
        <Pezzo show={!!link}>
          {/* A manual sync that works ends with a soft haptic; the automatic sync never vibrates. */}
          <QLoadingButton block label={reteKo ? 'Riprova' : 'Sincronizza'} doneText="Fatto" errorText="Non riuscito" pressHaptic="selection" successHaptic="light" onPress={sincronizza} />
        </Pezzo>
        <QUnfold show={!!link && !!progress} style={{ paddingTop: S[2] }}>
          <Text style={[qText.body, { color: C.inkMuted, textAlign: 'center' }]}>{progress}</Text>
        </QUnfold>
        <Pezzo show={!link}>
          <Testo muted>Collega il Foglio per iniziare.</Testo>
          <QField
            label="Link di collegamento"
            value={linkText}
            onChangeText={(t) => { setLinkText(t); setLinkError(null); }}
            hint="healthtosheets://collega#collega=…"
            help="Nel Foglio apri Estensioni › Apps Script, esegui impostaCodice e copia il link dal registro."
            error={linkError}
            underlineColorAndroid="transparent"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => collega(linkText)}
          />
          <QButton block label="Incolla e collega" onPress={incolla} />
        </Pezzo>
      </QCard>

      <QCard>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[2] }}>
          {healthLevel ? <PuntoStato level={overall} beat={beat} /> : null}
          <QLabel>Stato</QLabel>
        </View>
        <Pezzo show={!healthLevel}><QSkeleton rows={3} label="Controllo Health Connect" /></Pezzo>
        <Pezzo show={!!healthLevel && quieto && !details}>
          <Testo muted>Configurazione a posto: Health Connect, sincronizzazione automatica e batteria.</Testo>
        </Pezzo>
        <Pezzo show={!!healthLevel && (!quieto || details)}><Riga label="Health Connect" level={healthLevel ?? 'ok'} state={healthState} /></Pezzo>
        <Pezzo show={!!healthLevel && (!quieto || details)}><Riga label="Sincronizzazione automatica" level={autoLevel} state={autoState} /></Pezzo>
        <Pezzo show={!!healthLevel && !!batteryLevel && (!quieto || details)}><Riga label="Batteria" level={batteryLevel ?? 'ok'} state={batteryState} /></Pezzo>
        <Pezzo show={!!healthLevel && quieto}>
          <QButton small variant="ghost" label={details ? 'Nascondi i dettagli' : 'Mostra i dettagli'} onPress={() => setDetails((v) => !v)} />
        </Pezzo>
        <Pezzo show={overall !== 'ok' && !!link}>
          <QButton block variant="soft" label="Sistema nelle impostazioni" onPress={() => vai(1)} />
        </Pezzo>
      </QCard>
    </>
  );

  const missingText = [...missing.map((t) => TYPE_LABEL[t]), ...(backgroundMissing ? ['lettura in background'] : [])].join(', ');
  const healthMissing = !!health?.available && (missing.length > 0 || backgroundMissing);

  const impostazioniPage = (
    <>
      <QCard>
        <Testata title="Health Connect" level={healthLevel ?? undefined} state={healthLevel ? healthState : undefined} />
        <Pezzo show={!!healthError}><Testo danger>{healthError}</Testo></Pezzo>
        <Pezzo show={!health && !healthError}><Attesa>Controllo Health Connect…</Attesa></Pezzo>
        <Pezzo show={!!health && !health.available}><Testo danger>{health && !health.available ? health.reason : ''}</Testo></Pezzo>
        <Pezzo show={healthMissing}>
          <Testo muted>{`Mancano: ${missingText}.`}</Testo>
          <QButton block label="Dai i permessi" onPress={permessi} />
        </Pezzo>
        <Pezzo show={!!health?.available && !healthMissing}>
          <Testo muted>{`${granted.size} di ${TYPES.length} dati consentiti${health?.available && health.backgroundAvailable ? ', anche in background' : ''}.`}</Testo>
        </Pezzo>
        <Pezzo show={!!health?.available}>
          <QButton block variant="ghost" label="Apri Health Connect" onPress={openHealthConnectSettings} />
        </Pezzo>
      </QCard>

      <QCard>
        <Testata title="Sincronizzazione automatica" level={autoLevel} state={autoState} />
        <Pezzo show>
          <Testo muted>{`Ogni giorno dalle ${START_HOUR}, alla prima occasione, manda gli ultimi ${AUTO_DAYS} giorni completi.`}</Testo>
        </Pezzo>
        <Pezzo show={!link}><Testo danger>Collega prima il Foglio.</Testo></Pezzo>
        <Pezzo show={!!health?.available && !health.backgroundAvailable}>
          <Testo danger>Questo telefono non permette di leggere Health Connect in background.</Testo>
        </Pezzo>
        <Pezzo show={backgroundMissing}>
          <Testo danger>Manca il permesso di leggere i dati in background.</Testo>
          <QButton block label="Dai il permesso" onPress={permessi} />
        </Pezzo>
        <Pezzo show={!tasksAllowed}><Testo danger>Android non permette a questa app di lavorare in background.</Testo></Pezzo>
        <Pezzo show={!!last?.ok}>
          <Testo>{last?.ok ? `Ultima: ${when(last.at)}. Mandati da ${dayLabel(last.from)} a ${dayLabel(last.to)}: ${last.days} giorni e ${last.nights} notti.` : ''}</Testo>
        </Pezzo>
        <Pezzo show={!!last && !last.ok}>
          <Testo danger>{last && !last.ok ? `Ultima: ${when(last.at)}, non riuscita. ${last.reason}` : ''}</Testo>
          <Testo muted>{"Riprovo da sola, al massimo una volta all'ora."}</Testo>
        </Pezzo>
        <Pezzo show={!!link && !last}><Testo muted>Non è ancora partita.</Testo></Pezzo>
        <Pezzo show={!!auto?.runs.length}>
          <Text style={[qText.callout, { color: C.inkMuted }]}>
            {`Ultimi controlli di Android: ${(auto?.runs ?? []).slice(0, 6).map((r) => `${r.slice(8, 10)}/${r.slice(5, 7)} ${r.slice(11, 16)}`).join(', ')}`}
          </Text>
        </Pezzo>
      </QCard>

      <QCard>
        <Testata title="Batteria" level={batteryLevel ?? undefined} state={batteryLevel ? batteryState : undefined} />
        <Pezzo show={batteryOptimized === false}><Testo muted>{"L'app è esclusa dall'ottimizzazione della batteria."}</Testo></Pezzo>
        <Pezzo show={!!batteryOptimized}>
          <Testo muted>{'Android può sospendere l\'app e saltare la sincronizzazione.'}</Testo>
          <QButton block label="Escludi dall'ottimizzazione" onPress={escludiBatteria} />
        </Pezzo>
        <Pezzo show>
          <QButton block variant="ghost" label={samsungHelp ? 'Nascondi i passi per Samsung' : 'Mostra i passi per Samsung'} onPress={() => setSamsungHelp((v) => !v)} />
        </Pezzo>
        <Pezzo show={samsungHelp}>
          <Testo muted>Impostazioni › Batteria › Limiti utilizzo in background › App mai in sospensione › aggiungi Health to Sheets.</Testo>
          <Testo muted>{"Poi nelle impostazioni dell'app, alla voce Batteria, scegli Senza restrizioni."}</Testo>
          <QButton block variant="soft" label="Apri le impostazioni dell'app" onPress={impostazioniApp} />
        </Pezzo>
      </QCard>

      <QCard>
        <Testata title="Vibrazione" />
        <Pezzo show>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[3] }}>
            <View style={{ flex: 1 }}><Testo muted>Una breve vibrazione ai tocchi e, morbida, quando una sincronizzazione manuale riesce. Quella automatica non vibra.</Testo></View>
            <QSwitch label="Vibrazione" value={hapticsOn} onValueChange={setHapticsEnabled} />
          </View>
        </Pezzo>
        <Pezzo show={hapticsOn}>
          <Testo muted small>Prova le intensità</Testo>
          <QHapticTester />
        </Pezzo>
      </QCard>

      <QCard>
        <Testata title="Foglio Google" level={link ? 'ok' : 'warn'} state={link ? 'Collegato' : 'Non collegato'} />
        <Pezzo show={!!link}><QButton block variant="ghost" label="Scollega il Foglio" onPress={scollega} /></Pezzo>
        <Pezzo show={!link}><QButton block variant="soft" label="Collega il Foglio" onPress={() => vai(0)} /></Pezzo>
      </QCard>

      <View style={{ alignItems: 'center', gap: S[2] }}>
        <QButton small variant="soft" label="Informazioni" onPress={() => vai(INFO)} />
        <Testo muted small>{`Versione ${Application.nativeApplicationVersion ?? ''}`}</Testo>
      </View>
    </>
  );

  const informazioniPage = (
    <View style={{ flexGrow: 1, justifyContent: 'center' }}>
      <QAbout scene="health" art={ABOUT_ART} name="Health to Sheets" version={`Versione ${Application.nativeApplicationVersion ?? ''}`.trim()} focused={page === INFO} mascotLabel="Il cuore" />
    </View>
  );

  const diagnosiPage = (
    <>
      <QCard>
        <Testata title={dayLabel(day)} />
        <Pezzo show>
          <Testo muted>I dati grezzi di ogni app accanto al totale che va nel Foglio. Confrontali con Samsung Health.</Testo>
          <View style={{ flexDirection: 'row', gap: S[2], flexWrap: 'wrap' }}>
            <QButton small variant="soft" label="Giorno prima" onPress={() => leggiGiorno(addDays(day, -1))} />
            <QButton small variant="soft" label="Oggi" onPress={() => leggiGiorno(today())} />
            <QButton small variant="soft" label="Giorno dopo" onPress={() => leggiGiorno(addDays(day, 1))} disabled={day >= today()} />
          </View>
        </Pezzo>
        <Pezzo show={diagBusy}><Attesa>Leggo…</Attesa></Pezzo>
        <Pezzo show={!!diagError}><Testo danger>{diagError}</Testo></Pezzo>
        <Pezzo show={!diag && !diagBusy && !diagError}><Cuore source={ART.diagnosi} width={136} /></Pezzo>
        <Pezzo show={!diag && !diagBusy && !diagError}><QButton block label="Leggi questo giorno" onPress={() => leggiGiorno(day)} /></Pezzo>
        <Pezzo show={!!diag && diag.every((d) => d.sources.length === 0 && d.items.length === 0)}>
          <CuoreVivo />
          <Testo muted>Per questo giorno Health Connect non ha dati.</Testo>
        </Pezzo>
        <Pezzo show={!!diag}>
          {diag?.map((d) => (
            <View key={d.type} style={{ gap: S[1] }}>
              <QLabel>{TYPE_LABEL[d.type]}</QLabel>
              <Text style={[qText.body, qFont('700'), { color: C.ink }]}>{d.total}</Text>
              {d.sources.map((s) => <Testo key={s.source} muted>{`${s.source}: ${s.text}`}</Testo>)}
              {d.items.map((it, i) => <Text key={i} style={[qText.callout, { color: C.inkMuted }]}>{it}</Text>)}
            </View>
          ))}
        </Pezzo>
      </QCard>
    </>
  );

  const titles = ['Health to Sheets', 'Impostazioni', 'Diagnosi', 'Informazioni'];

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Pagine index={page} pages={[sincronizzaPage, impostazioniPage, diagnosiPage, informazioniPage]} at={[0, 1, 2, 1.5]} insets={insets} />
      <QTopBar title={titles[page]} onBack={page === INFO ? () => setPage(1) : undefined} topInset={insets.top} />
      <QFloatingTabBar iconOnly bottomInset={insets.bottom} items={TABS} index={page === INFO ? 1 : page} onChange={vai} />
    </View>
  );
}

export default function App() {
  const haptics = useHapticsEnabled();
  return (
    <SafeAreaProvider>
      <QuieteProvider theme={APP_THEME} haptics={haptics}>
        <StatusBar style="light" />
        <Schermata />
      </QuieteProvider>
    </SafeAreaProvider>
  );
}
