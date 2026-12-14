// Prototype: one screen with three cards. Health Connect (permissions), the Sheet (connect once,
// then "Sincronizza") and a diagnostic view that shows one day's raw records per source app, to find
// out where wrong numbers come from.
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { QButton, QCard, QField, QLabel, QLoadingButton, QuieteProvider, qFont, qText } from 'quiete';
import { addDays, dayLabel, today } from './lib/days';
import {
  TYPES, TYPE_LABEL, askPermissions, checkHealth, diagnose, openHealthConnectSettings, readRange,
  type Diagnosis, type HealthState,
} from './lib/health';
import {
  SheetError, forgetLink, loadLastSync, loadLink, parseLink, saveLastSync, saveLink, send, type Link,
} from './lib/sheet';
import { sendRawDump } from './lib/rawdump';
import { APP_THEME, C, S } from './lib/theme';

/** First sync: the last 30 days. Then from two days before the last sync, so late data is fixed. */
const FIRST_DAYS = 30;
const OVERLAP_DAYS = 2;

function Testo({ children, muted, danger }: { children: React.ReactNode; muted?: boolean; danger?: boolean }) {
  return <Text style={[qText.body, { color: danger ? C.danger : muted ? C.inkMuted : C.ink }]}>{children}</Text>;
}

function Schermata() {
  const insets = useSafeAreaInsets();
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

  useEffect(() => {
    checkHealth().then(
      (h) => { setHealth(h); setHealthError(null); },
      (e) => setHealthError(`Errore di Health Connect: ${String((e as Error)?.message ?? e)}`),
    );
    loadLink().then(setLink);
    loadLastSync().then(setLastSync);
  }, []);

  const granted = health?.available ? health.granted : new Set<never>();
  const missing = TYPES.filter((t) => !granted.has(t));

  const permessi = async () => {
    if (!health?.available) return;
    try {
      const g = await askPermissions(health.historyAvailable);
      setHealth({ ...health, granted: g });
    } catch (e) {
      setHealthError(`Non sono riuscito a chiedere i permessi: ${String((e as Error)?.message ?? e)}`);
    }
  };

  const collega = async (text: string) => {
    const l = parseLink(text);
    if (!l) { setLinkError('Questo non è il link del Foglio: copialo di nuovo dal registro di impostaCodice.'); return; }
    await saveLink(l);
    setLink(l);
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
    setLink(null);
    setLastSync(null);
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

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.bg }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: insets.top + S[6], paddingBottom: insets.bottom + S[8], paddingHorizontal: S[4], gap: S[5] }}
    >
      <Text style={[qText.display, qFont('800'), { color: C.ink }]}>Health to Sheets</Text>

      <QCard title="Health Connect" meta={health?.available ? `${granted.size} di ${TYPES.length} dati consentiti` : undefined}>
        <View style={{ gap: S[3] }}>
          {healthError ? <Testo danger>{healthError}</Testo> : null}
          {!health ? <Testo muted>Controllo Health Connect…</Testo> : null}
          {health && !health.available ? <Testo danger>{health.reason}</Testo> : null}
          {health?.available && missing.length ? (
            <>
              <Testo muted>Mancano: {missing.map((t) => TYPE_LABEL[t]).join(', ')}.</Testo>
              <QButton block label="Dai i permessi" onPress={permessi} />
            </>
          ) : null}
          {health?.available && !missing.length ? <Testo muted>Passi, cibo, battito, battito a riposo e sonno: tutto consentito.</Testo> : null}
          {health?.available ? <QButton block variant="ghost" label="Apri Health Connect" onPress={openHealthConnectSettings} /> : null}
        </View>
      </QCard>

      <QCard title="Foglio Google" meta={link ? 'Collegato' : 'Non collegato'}>
        <View style={{ gap: S[3] }}>
          {link ? (
            <>
              <Testo muted>{lastSync ? `Ultima sincronizzazione fino a ${dayLabel(lastSync)}.` : `La prima sincronizzazione manda gli ultimi ${FIRST_DAYS} giorni.`}</Testo>
              <QLoadingButton label="Sincronizza" doneText="Fatto" errorText="Non riuscito" onPress={sincronizza} />
              {progress ? <Testo muted>{progress}</Testo> : null}
              <QButton block variant="ghost" label="Scollega il Foglio" onPress={scollega} />
            </>
          ) : (
            <>
              <QField
                label="Link di collegamento"
                value={linkText}
                onChangeText={(t) => { setLinkText(t); setLinkError(null); }}
                hint="healthtosheets://collega#collega=…"
                help="Nel Foglio apri Estensioni › Apps Script, esegui impostaCodice e copia il link che compare nel registro."
                error={linkError}
                underlineColorAndroid="transparent"
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={() => collega(linkText)}
              />
              <QButton block label="Incolla e collega" onPress={incolla} />
            </>
          )}
        </View>
      </QCard>

      <QCard title="Diagnosi" meta={dayLabel(day)}>
        <View style={{ gap: S[3] }}>
          <Testo muted>Per un giorno mostra i dati grezzi di ogni app accanto al totale che va nel Foglio. Confrontali con Samsung Health.</Testo>
          <View style={{ flexDirection: 'row', gap: S[2] }}>
            <QButton small variant="soft" label="Giorno prima" onPress={() => leggiGiorno(addDays(day, -1))} />
            <QButton small variant="soft" label="Oggi" onPress={() => leggiGiorno(today())} />
            <QButton small variant="soft" label="Giorno dopo" onPress={() => leggiGiorno(addDays(day, 1))} disabled={day >= today()} />
          </View>
          {diagBusy ? <Testo muted>Leggo…</Testo> : null}
          {diagError ? <Testo danger>{diagError}</Testo> : null}
          {!diag && !diagBusy && !diagError ? <QButton block label="Leggi questo giorno" onPress={() => leggiGiorno(day)} /> : null}
          {diag?.map((d) => (
            <View key={d.type} style={{ gap: S[1] }}>
              <QLabel>{TYPE_LABEL[d.type]}</QLabel>
              <Testo>{d.total}</Testo>
              {d.sources.map((s) => <Testo key={s.source} muted>{`${s.source}: ${s.text}`}</Testo>)}
              {d.items.map((it, i) => <Text key={i} style={[qText.callout, { color: C.inkMuted }]}>{it}</Text>)}
            </View>
          ))}
        </View>
      </QCard>
      {__DEV__ ? (
        <QCard title="Sviluppo" meta="Solo nella versione Dev">
          <View style={{ gap: S[3] }}>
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
            {dumpStep ? <Testo muted>{dumpStep}</Testo> : null}
          </View>
        </QCard>
      ) : null}
    </ScrollView>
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
