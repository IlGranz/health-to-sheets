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
import { useCallback, useEffect, useRef, useState } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { AppState, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  QBreathe, QButton, QCard, QField, QFloatingTabBar, QLabel, QLoadingButton, QSkeleton, QTopBar, QUnfold, QuieteProvider, qEase, qFont,
  qTabBarSpace, qText, qTokens, qTopBarHeight, useQ, type QTabItem,
} from 'quiete';
import { addDays, dayLabel, today } from './lib/days';
import {
  TYPES, TYPE_LABEL, askPermissions, checkHealth, diagnose, openHealthConnectSettings, readRange,
  type Diagnosis, type HealthState,
} from './lib/health';
import {
  SheetError, forgetLink, loadLastSync, loadLink, parseLink, saveLastSync, saveLink, send, type Link,
} from './lib/sheet';
import {
  AUTO_DAYS, START_HOUR, allowRetryNow, backgroundTasksAllowed, loadAutoStatus, startAutoSync, stopAutoSync, type AutoStatus,
} from './lib/autosync';
import { sendRawDump } from './lib/rawdump';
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

/** A short wait inside a card: the Breathe cloud with its line of text. */
function Attesa({ children }: { children: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S[3] }}>
      <QBreathe size={56} label={children} />
      <Testo muted>{children}</Testo>
    </View>
  );
}

/** The Page move for tabs: the new tab slides 24px in from the side of its tab while it fades in
 *  (dur-slow, ease-soft), and the old one leaves the other way, faster (dur-slow x 0.6, ease-exit).
 *  Reduced motion: a dur-quick fade of the new tab only. The old tab is drawn on top of the new one
 *  while it leaves, so the scroll content keeps the new tab's height. */
const PAGE_SHIFT = 24;
function Pagina({ children, dir, enter }: { children: React.ReactNode; dir: number; enter: boolean }) {
  const { reduce } = useQ();
  const v = useSharedValue(enter ? 0 : 1);
  useEffect(() => {
    if (enter) v.value = withTiming(1, { duration: reduce ? qTokens.duration.quick : qTokens.duration.slow, easing: qEase.soft });
  }, [enter, reduce, v]);
  const a = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateX: reduce ? 0 : dir * PAGE_SHIFT * (1 - v.value) }] }));
  return <Animated.View style={[{ gap: S[5] }, a]}>{children}</Animated.View>;
}
/** The old tab leaves alone: it fades out (dur-slow x 0.5) and only then the new tab is mounted,
 *  so the two never overlap. Its own position is in the flow, so nothing jumps. */
function PaginaUscente({ children, dir }: { children: React.ReactNode; dir: number }) {
  const v = useSharedValue(1);
  useEffect(() => {
    v.value = withTiming(0, { duration: qTokens.duration.slow * 0.5, easing: qEase.exit });
  }, [v]);
  const a = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateX: dir * PAGE_SHIFT * (1 - v.value) }] }));
  return (
    <Animated.View pointerEvents="none" style={[{ gap: S[5] }, a]}>
      {children}
    </Animated.View>
  );
}
function Pagine({ index, pages }: { index: number; pages: React.ReactNode[] }) {
  const { reduce } = useQ();
  const [st, setSt] = useState<{ shown: number; dir: number; entered: boolean }>({ shown: index, dir: 1, entered: false });
  const leaving = st.shown !== index;
  // The new tab comes from the side of its tab: a tab to the right enters from the right.
  const dirNext = index > st.shown ? 1 : -1;
  useEffect(() => {
    if (!leaving) return;
    const show = () => setSt({ shown: index, dir: dirNext, entered: true });
    if (reduce) { show(); return; }
    const t = setTimeout(show, qTokens.duration.slow * 0.5);
    return () => clearTimeout(t);
  }, [leaving, index, dirNext, reduce]);
  if (leaving && !reduce) {
    return <PaginaUscente key={`out${st.shown}`} dir={-dirNext}>{pages[st.shown]}</PaginaUscente>;
  }
  return (
    <View style={{ gap: S[5] }}>
      <Pagina key={st.shown} dir={st.dir} enter={st.entered}>{pages[st.shown]}</Pagina>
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

function Schermata() {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(0);
  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [day, setDay] = useState(today());
  const [diag, setDiag] = useState<Diagnosis[] | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [dumpStep, setDumpStep] = useState<string | null>(null);
  const [auto, setAuto] = useState<AutoStatus | null>(null);
  const [batteryOptimized, setBatteryOptimized] = useState<boolean | null>(null);
  const [tasksAllowed, setTasksAllowed] = useState(true);
  const [samsungHelp, setSamsungHelp] = useState(false);

  /** What can change outside the app: the automatic sync's outcome and the battery setting. */
  const refreshAuto = useCallback(() => {
    allowRetryNow().catch(() => undefined).then(loadAutoStatus).then(setAuto);
    loadLastSync().then(setLastSync);
    Battery.isBatteryOptimizationEnabledAsync().then(setBatteryOptimized, () => setBatteryOptimized(null));
    backgroundTasksAllowed().then(setTasksAllowed, () => setTasksAllowed(true));
  }, []);

  useEffect(() => {
    checkHealth().then(
      (h) => { setHealth(h); setHealthError(null); },
      (e) => setHealthError(`Errore di Health Connect: ${String((e as Error)?.message ?? e)}`),
    );
    loadLink().then((l) => {
      setLink(l);
      if (l) startAutoSync().catch(() => undefined);
    });
    refreshAuto();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') refreshAuto(); });
    return () => sub.remove();
  }, [refreshAuto]);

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
    setAuto(null);
  };

  const sincronizza = async () => {
    if (!link) throw new Error('Collega prima il Foglio.');
    if (!granted.size) throw new Error('Dai prima i permessi di Health Connect.');
    const to = today();
    const from = lastSync ? addDays(lastSync, -OVERLAP_DAYS) : addDays(to, -(FIRST_DAYS - 1));
    try {
      const { days, nights } = await readRange(from, to, granted, (n, of) => setProgress(`Leggo il giorno ${n} di ${of}…`));
      setProgress('Scrivo nel Foglio…');
      const r = await send(link, days, nights);
      await saveLastSync(to);
      setLastSync(to);
      setProgress(`Scritti ${r.days} giorni e ${r.nights} notti.`);
    } catch (e) {
      setProgress(null);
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
  const overallState = overall === 'ok' ? 'Tutto a posto' : overall === 'warn' ? 'Da sistemare' : 'Da controllare';

  const vai = (i: number) => {
    setPage(i);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const sincronizzaPage = (
    <>
      <QCard>
        <QLabel>Foglio Google</QLabel>
        <Text style={[qText.title1, { color: LEVEL_COLOR[overall], marginTop: S[1] }]}>{overallState}</Text>
        <Pezzo show={!!link}>
          <Testo muted small>{lastSync ? `Aggiornato fino a ${dayLabel(lastSync)}.` : `Mai sincronizzato. La prima volta manda gli ultimi ${FIRST_DAYS} giorni.`}</Testo>
        </Pezzo>
        <Pezzo show={!!link && !!last?.ok}>
          <Testo muted small>{last?.ok ? `Automatica: ${when(last.at)}.` : ''}</Testo>
        </Pezzo>
        <Pezzo show={!!link && !!last && !last.ok}>
          <Testo danger>{last && !last.ok ? `Automatica non riuscita ${when(last.at)}. ${last.reason}` : ''}</Testo>
        </Pezzo>
        <Pezzo show={!!link}>
          <QLoadingButton block label="Sincronizza" doneText="Fatto" errorText="Non riuscito" onPress={sincronizza} />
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
        <QLabel>Stato</QLabel>
        <Pezzo show={!healthLevel}><QSkeleton rows={3} label="Controllo Health Connect" /></Pezzo>
        <Pezzo show={!!healthLevel}><Riga label="Health Connect" level={healthLevel ?? 'ok'} state={healthState} /></Pezzo>
        <Pezzo show={!!healthLevel}><Riga label="Sincronizzazione automatica" level={autoLevel} state={autoState} /></Pezzo>
        <Pezzo show={!!healthLevel && !!batteryLevel}><Riga label="Batteria" level={batteryLevel ?? 'ok'} state={batteryState} /></Pezzo>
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
        <Testata title="Foglio Google" level={link ? 'ok' : 'warn'} state={link ? 'Collegato' : 'Non collegato'} />
        <Pezzo show={!!link}><QButton block variant="ghost" label="Scollega il Foglio" onPress={scollega} /></Pezzo>
        <Pezzo show={!link}><QButton block variant="soft" label="Collega il Foglio" onPress={() => vai(0)} /></Pezzo>
      </QCard>
    </>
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
        <Pezzo show={!diag && !diagBusy && !diagError}><QButton block label="Leggi questo giorno" onPress={() => leggiGiorno(day)} /></Pezzo>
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
      {__DEV__ ? (
        <QCard>
          <Testata title="Sviluppo" level="warn" state="Solo versione Dev" />
          <Pezzo show>
            <Testo muted>Manda al PC (adb reverse, porta 18765) tutti i record grezzi degli ultimi 31 giorni.</Testo>
            <QLoadingButton
              label="Esporta grezzi al PC"
              doneText="Inviati"
              errorText="Non riuscito"
              onPress={async () => {
                try {
                  const n = await sendRawDump(addDays(today(), -30), today(), setDumpStep);
                  setDumpStep(`Inviati: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(', ')}`);
                } catch (e) {
                  setDumpStep(`Errore: ${e instanceof Error ? e.message : String(e)}`);
                  throw e;
                }
              }}
            />
          </Pezzo>
          <Pezzo show={!!dumpStep}><Testo muted>{dumpStep}</Testo></Pezzo>
        </QCard>
      ) : null}
    </>
  );

  const titles = ['Health to Sheets', 'Impostazioni', 'Diagnosi'];

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: qTopBarHeight(insets.top) + S[4], paddingBottom: qTabBarSpace(insets.bottom), paddingHorizontal: S[4], gap: S[5] }}
      >
        <Pagine index={page} pages={[sincronizzaPage, impostazioniPage, diagnosiPage]} />
      </ScrollView>
      <QTopBar title={titles[page]} topInset={insets.top} />
      <QFloatingTabBar iconOnly bottomInset={insets.bottom} items={TABS} index={page} onChange={vai} />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <QuieteProvider theme={APP_THEME}>
        <StatusBar style="light" />
        <Schermata />
      </QuieteProvider>
    </SafeAreaProvider>
  );
}
