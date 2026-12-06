"use client";
import { useEffect, useState, type ChangeEvent } from "react";
import { FileUp, Megaphone, Pencil, RotateCcw, Trash2, Upload } from "lucide-react";
import {
  AD_IMPORT_PLATFORM_LABEL,
  AD_IMPORT_PLATFORMS,
  DATE_FORMAT_LABEL,
  DATE_FORMATS,
  IMPORT_FIELD_LABEL,
  IMPORT_FIELDS,
  MAX_IMPORT_FILE_BYTES,
  RECONCILE_RULES,
  REQUIRED_FIELDS,
  ROW_PROBLEM_WORDS,
  type AdImportPlatform,
  type DateFormat,
  type ImportField,
  type RowChange,
  type RowProblem,
} from "@app/shared/adCostImport";
import { ConfirmDialog, Dialog, Skeleton, useAction } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Alert } from "@/components/ui";
import { ApiError, api, fmtMoney, joinLiveChannel, LIVE_DATA_CHANGED_EVENT, liveDataChanged, useApi } from "@/lib/api";
import { MiniTile, PlCard } from "./PlKit";
import { fileToCsv, SpreadsheetError } from "./spreadsheetToCsv";

/** What the file picker offers: CSV and text, Excel and OpenDocument spreadsheets (converted to CSV on the way in). */
const ACCEPTED_FILES = ".csv,.tsv,.txt,text/csv,.xlsx,.xlsm,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet";

// ---------------------------------------------------------------------------
// Advertising costs imported from CSV files (Profit & Loss → Expenses; the rules in
// @app/shared/adCostImport, the server's side in core adCostImports.ts). The card shows what was
// imported, Meta and Google apart, month by month or year by year, the return on it where the files
// had the revenue, and every import with its roll back. The import itself is a dialog in steps:
// choose the platform and the file, check the columns, read the preview, import.
// ---------------------------------------------------------------------------

type Mapping = Record<ImportField, number | null>;

interface PreviewRow {
  line: number;
  day: string | null;
  endDay: string | null;
  campaign: string;
  adSet: string | null;
  account: string | null;
  spend: number | null;
  currency: string | null;
  amount: number | null;
  conversionValue: number | null;
  problems: RowProblem[];
  change: RowChange;
  was: number | null;
}

interface RemovalRow {
  day: string;
  endDay: string | null;
  campaign: string;
  adSet: string | null;
  account: string | null;
  was: number;
  line: number | null;
  reason: "no_spend" | "not_in_file";
}

interface Preview {
  platform: AdImportPlatform;
  fileName: string;
  storeCurrency: string;
  headers: string[];
  headerRow: number;
  mapping: Mapping;
  missing: ImportField[];
  dateFormat: DateFormat | null;
  dateAmbiguous: boolean;
  fileCurrency: string;
  currencies: Array<{ currency: string; rows: number; spend: number; rate: number | null; amount: number | null }>;
  needsRates: string[];
  counts: {
    rows: number;
    ready: number;
    invalid: number;
    skipped: number;
    awaitingRate: number;
    duplicateInFile: number;
    alreadyImported: number;
    new: number;
    updated: number;
    removed: number;
    notInFile: number;
    editedOverwritten: number;
  };
  replace: boolean;
  netChange: number | null;
  removals: RemovalRow[];
  total: number | null;
  revenue: number | null;
  from: string | null;
  to: string | null;
  sample: PreviewRow[];
  problems: PreviewRow[];
  warnings: {
    sameFile: { id: string; fileName: string; importedAt: string } | null;
    coveredByConnection: number;
    manualAdCosts: Array<{ id: string; name: string; category: string; startsOn: string }>;
  };
}

interface ImportItem {
  id: string;
  platform: AdImportPlatform;
  fileName: string;
  currency: string;
  status: "imported" | "rolled_back";
  rowsTotal: number;
  rowsImported: number;
  rowsSkipped: number;
  rowsInvalid: number;
  rowsUpdated: number;
  rowsRemoved: number;
  replaceMissing: boolean;
  totalAmount: number;
  firstDay: string | null;
  lastDay: string | null;
  rates: Record<string, number>;
  createdAt: string;
  rolledBackAt: string | null;
}

interface Period {
  period: string;
  meta: number;
  google: number;
  total: number;
}

interface Overview {
  currency: string;
  totals: { meta: number; google: number; total: number };
  leftOut: Partial<Record<AdImportPlatform, number>>;
  roas: { revenue: number; spend: number; value: number } | null;
  /** Store net sales ÷ imported spend on the same days: shown when the files carry no conversion value. */
  mer: { sales: number; spend: number; value: number; from: string; to: string } | null;
  monthly: Period[];
  yearly: Period[];
  imports: ImportItem[];
}

interface RecordItem {
  id: string;
  importId: string;
  platform: AdImportPlatform;
  day: string;
  endDay: string | null;
  account: string | null;
  campaign: string;
  adSet: string | null;
  spend: number;
  currency: string;
  rate: number;
  amount: number;
  revenue: number | null;
  edited: boolean;
}

const fmtDay = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const daysOf = (r: { day: string | null; endDay: string | null }) => (r.endDay ? `${fmtDay(r.day)} – ${fmtDay(r.endDay)}` : fmtDay(r.day));

/** The card on Profit & Loss → Expenses. */
export function ImportedAdCosts({ base, canManage, onChanged }: { base: string; canManage: boolean; onChanged: () => Promise<void> }) {
  const ov = useApi<Overview>(`${base}/ad-cost-imports`);
  const [wizard, setWizard] = useState(false);
  const [grain, setGrain] = useState<"monthly" | "yearly">("monthly");
  const [records, setRecords] = useState<{ importId: string | null; title: string } | null>(null);
  const [rollback, setRollback] = useState<ImportItem | null>(null);
  const { busy, run } = useAction();
  const changed = async () => {
    await ov.reload();
    await onChanged();
    // Every live view (the dashboard's ad spend and returns, open in another part of the app) asks again now.
    liveDataChanged();
  };
  // An import, change or roll back elsewhere (another tab, another page): the card follows by itself.
  const { reload } = ov;
  useEffect(() => {
    const again = () => void reload();
    joinLiveChannel();
    window.addEventListener(LIVE_DATA_CHANGED_EVENT, again);
    return () => window.removeEventListener(LIVE_DATA_CHANGED_EVENT, again);
  }, [reload]);
  const d = ov.data;
  const cur = d?.currency ?? "USD";
  const money = (n: number) => fmtMoney(n, cur);
  const periods = d ? d[grain] : [];
  const peak = Math.max(1, ...periods.map((p) => p.total));
  const active = d?.imports.filter((i) => i.status === "imported") ?? [];

  return (
    <PlCard
      id="pl-imported-ads"
      icon={<Megaphone aria-hidden className="h-5 w-5" />}
      title="Imported advertising costs"
      sub="Ad spend from Meta Ads or Google Ads reports you upload: for accounts that aren't connected, or for the months before they were. It counts in your expenses and profit as advertising."
      actions={
        canManage && (
          <button type="button" className="btn-primary h-9 gap-1.5 px-3 text-[13px]" onClick={() => setWizard(true)} data-testid="ad-import-open">
            <Upload aria-hidden className="h-4 w-4" />
            Import Advertising Costs
          </button>
        )
      }
    >
      {ov.error && !d && <LoadError what="your imported advertising costs" error={ov.error} onRetry={() => void ov.reload()} busy={ov.loading} />}
      {!d && !ov.error && <Skeleton lines={4} />}
      {d && (
        <div className="space-y-5">
          {d.imports.length === 0 ? (
            <p className="text-sm text-muted" data-testid="ad-import-empty">
              Nothing imported yet. {canManage ? "Download a report from Ads Manager or Google Ads as a CSV file, then import it here." : "Someone who manages costs can import reports here."}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MiniTile label="Meta ads (imported)" value={money(d.totals.meta)} testid="ad-import-meta" />
                <MiniTile label="Google ads (imported)" value={money(d.totals.google)} testid="ad-import-google" />
                <MiniTile label="Total imported ad spend" value={money(d.totals.total)} note="As counted in your profit" testid="ad-import-total" />
                {d.roas || !d.mer ? (
                  <MiniTile
                    label="Return on ad spend"
                    value={d.roas ? `${d.roas.value.toFixed(2)}×` : null}
                    help="The revenue Meta or Google credit to the ads, divided by what they cost. Only over the days whose files had a conversion value column."
                    note={d.roas ? `${money(d.roas.revenue)} attributed revenue` : "Needs a conversion value column or store sales on those days"}
                    testid="ad-import-roas"
                  />
                ) : (
                  <MiniTile
                    label="Sales ÷ ad spend"
                    value={`${d.mer.value.toFixed(2)}×`}
                    help={`Your store's net sales divided by the imported ad spend, over the same days (${fmtDay(d.mer.from)} – ${fmtDay(d.mer.to)}). Every sale counts, whatever brought it: the reports have no conversion value column, so the revenue Meta or Google credit to the ads isn't known.`}
                    note={`${money(d.mer.sales)} store net sales`}
                    testid="ad-import-roas"
                  />
                )}
              </div>
              {(d.leftOut.meta || d.leftOut.google) && (
                <Alert kind="info">
                  {(["meta", "google"] as const)
                    .filter((p) => d.leftOut[p])
                    .map((p) => `${money(d.leftOut[p]!)} of imported ${AD_IMPORT_PLATFORM_LABEL[p]} spend`)
                    .join(" and ")}{" "}
                  falls on days your connected account already reports, so it is counted once, from the account.
                </Alert>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Ad spend over time</h3>
                  <div className="flex gap-1 rounded-lg bg-home-soft p-1 text-xs" role="group" aria-label="Show by">
                    {(["monthly", "yearly"] as const).map((g) => (
                      <button key={g} type="button" aria-pressed={grain === g} className={`rounded-md px-2.5 py-1 font-medium ${grain === g ? "bg-surface shadow-sm" : "text-muted"}`} onClick={() => setGrain(g)}>
                        {g === "monthly" ? "Monthly" : "Yearly"}
                      </button>
                    ))}
                  </div>
                </div>
                <ul className="space-y-1.5" data-testid="ad-import-trend">
                  {periods.map((p) => (
                    <li key={p.period} className="grid grid-cols-[5.5rem_1fr_6.5rem] items-center gap-3 text-sm">
                      <span className="text-muted tabular-nums">{grain === "monthly" ? new Date(`${p.period}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" }) : p.period}</span>
                      <span className="flex h-3 overflow-hidden rounded bg-home-soft" title={`Meta ${money(p.meta)} · Google ${money(p.google)}`}>
                        <span className="h-full bg-[#1877F2]" style={{ width: `${(p.meta / peak) * 100}%` }} />
                        <span className="h-full bg-[#FBBC04]" style={{ width: `${(p.google / peak) * 100}%` }} />
                      </span>
                      <span className="text-right tabular-nums">{money(p.total)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 flex gap-4 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm bg-[#1877F2]" aria-hidden /> Meta
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm bg-[#FBBC04]" aria-hidden /> Google
                  </span>
                </p>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Import history</h3>
                  {active.length > 0 && (
                    <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setRecords({ importId: null, title: "Every imported record" })}>
                      View all records
                    </button>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" data-testid="ad-import-history">
                    <thead className="bg-home-soft text-left text-xs text-muted">
                      <tr>
                        <th className="px-3 py-2 font-medium">Uploaded</th>
                        <th className="px-3 py-2 font-medium">Platform and file</th>
                        <th className="px-3 py-2 font-medium">Dates</th>
                        <th className="px-3 py-2 text-right font-medium">Rows</th>
                        <th className="px-3 py-2 text-right font-medium">Amount</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {d.imports.map((i) => (
                        <tr key={i.id} className="border-t border-home-line" data-testid="ad-import-row">
                          <td className="px-3 py-2 whitespace-nowrap">{new Date(i.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium">{AD_IMPORT_PLATFORM_LABEL[i.platform]}</div>
                            <div className="max-w-[16rem] truncate text-xs text-muted" title={i.fileName}>
                              {i.fileName}
                              {Object.keys(i.rates).length > 0 && ` · ${Object.entries(i.rates).map(([c, r]) => `1 ${c} = ${r} ${i.currency}`).join(", ")}`}
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{daysOf({ day: i.firstDay, endDay: i.lastDay !== i.firstDay ? i.lastDay : null })}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                            {i.rowsImported} imported
                            {(i.rowsUpdated > 0 || i.rowsRemoved > 0) && (
                              <div className="text-xs text-muted">
                                {[i.rowsUpdated > 0 && `${i.rowsUpdated} updated`, i.rowsRemoved > 0 && `${i.rowsRemoved} taken to 0`].filter(Boolean).join(", ")}
                              </div>
                            )}
                            {(i.rowsSkipped > 0 || i.rowsInvalid > 0) && <div className="text-xs text-muted">{i.rowsSkipped + i.rowsInvalid} left out</div>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{i.status === "rolled_back" ? <span className="text-muted">Rolled back</span> : fmtMoney(i.totalAmount, i.currency)}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {i.status === "imported" && (
                              <>
                                <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setRecords({ importId: i.id, title: `${AD_IMPORT_PLATFORM_LABEL[i.platform]}: ${i.fileName}` })}>
                                  Records
                                </button>
                                {canManage && (
                                  <button type="button" className="ml-3 inline-flex items-center gap-1 text-sm font-medium text-danger hover:underline" onClick={() => setRollback(i)} data-testid="ad-import-rollback">
                                    <RotateCcw aria-hidden className="h-3.5 w-3.5" />
                                    Roll back
                                  </button>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <ImportWizard open={wizard} onClose={() => setWizard(false)} base={base} onImported={changed} />
      <RecordsDialog open={!!records} title={records?.title ?? ""} importId={records?.importId ?? null} base={base} currency={cur} canManage={canManage} onClose={() => setRecords(null)} onChanged={changed} />
      <ConfirmDialog
        open={!!rollback}
        title="Roll back this import?"
        confirmLabel="Roll back"
        danger
        busy={busy === "rollback"}
        onCancel={() => setRollback(null)}
        onConfirm={async () => {
          const r = rollback!;
          const ok = await run("rollback", "roll back the import", async () => {
            const res = await api<{ removed: number; restored: number }>(`${base}/ad-cost-imports/${r.id}/rollback`, { method: "POST" });
            return `Rolled back: ${res.removed} record${res.removed === 1 ? "" : "s"} removed${res.restored ? `, ${res.restored} put back to the values an earlier import had` : ""}.`;
          });
          if (ok) {
            setRollback(null);
            await changed();
          }
        }}
      >
        {rollback && (
          <p>
            Every record still left of {rollback.fileName} ({fmtMoney(rollback.totalAmount, rollback.currency)}) is removed from your expenses and profit; records it updated get back the values an earlier import gave them. The import stays in the history as rolled back, and you can import the file again.
          </p>
        )}
      </ConfirmDialog>
    </PlCard>
  );
}

type Step = "file" | "preview" | "done";

/** Upload CSV → select platform → map columns → preview → confirm → done. */
function ImportWizard({ open, onClose, base, onImported }: { open: boolean; onClose: () => void; base: string; onImported: () => Promise<void> }) {
  const [step, setStep] = useState<Step>("file");
  const [platform, setPlatform] = useState<AdImportPlatform | null>(null);
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Partial<Mapping> | null>(null);
  const [dateFormat, setDateFormat] = useState<DateFormat | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [replace, setReplace] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showColumns, setShowColumns] = useState(false);
  const [result, setResult] = useState<ImportItem | null>(null);
  const { busy, run } = useAction();

  const reset = () => {
    setStep("file");
    setPlatform(null);
    setFile(null);
    setFileError(null);
    setMapping(null);
    setDateFormat(null);
    setCurrency(null);
    setRates({});
    setReplace(false);
    setPreview(null);
    setPreviewError(null);
    setShowColumns(false);
    setResult(null);
  };
  const close = () => {
    onClose();
    reset();
  };

  const numericRates = Object.fromEntries(
    Object.entries(rates)
      .map(([c, v]) => [c, Number(v.replace(",", "."))] as const)
      .filter(([, v]) => Number.isFinite(v) && v > 0),
  );
  const request = () => ({
    platform,
    fileName: file!.name,
    content: file!.content,
    ...(mapping ? { mapping } : {}),
    ...(dateFormat ? { dateFormat } : {}),
    ...(currency ? { currency } : {}),
    ...(Object.keys(numericRates).length ? { rates: numericRates } : {}),
    ...(replace ? { replace: true } : {}),
  });

  // The preview follows every choice (a column, the date format, a currency, a rate), a moment after it.
  const ask = JSON.stringify(step === "preview" && file && platform ? request() : null);
  useEffect(() => {
    if (ask === "null") return;
    let stale = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const p = await api<Preview>(`${base}/ad-cost-imports/preview`, { method: "POST", body: JSON.parse(ask), timeoutMs: 60_000 });
        if (stale) return;
        setPreview(p);
        setPreviewError(null);
        if (p.missing.length) setShowColumns(true);
      } catch (e) {
        if (!stale) setPreviewError(e instanceof ApiError ? e.message : "The file couldn't be read. Try again.");
      } finally {
        if (!stale) setLoading(false);
      }
    }, 350);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [ask, base]);

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    setFile(null);
    setFileError(null);
    if (!f) return;
    if (f.size === 0) return setFileError("The file is empty.");
    // An Excel or OpenDocument spreadsheet is converted to CSV here; a CSV is read as it is.
    let read: { name: string; content: string };
    try {
      read = await fileToCsv(f.name, new Uint8Array(await f.arrayBuffer()));
    } catch (err) {
      return setFileError(err instanceof SpreadsheetError ? err.message : "The file couldn't be read. Try again, or choose the report as a CSV file.");
    }
    if (new Blob([read.content]).size > MAX_IMPORT_FILE_BYTES) return setFileError("The file is larger than 5 MB. Export fewer days or fewer columns.");
    if (!read.content.trim()) return setFileError("The file is empty.");
    setFile({ name: read.name, content: read.content });
  }

  async function confirm() {
    let saved: ImportItem | null = null;
    const ok = await run("import", "import the advertising costs", async () => {
      saved = (await api<{ import: ImportItem }>(`${base}/ad-cost-imports`, { method: "POST", body: request(), timeoutMs: 120_000 })).import;
    });
    if (ok && saved) {
      setResult(saved);
      setStep("done");
      await onImported();
    }
  }

  const p = preview;
  const changes = p ? p.counts.ready + p.counts.removed : 0;
  const blocked = !p || loading || p.missing.length > 0 || p.dateAmbiguous || p.needsRates.length > 0 || changes === 0;
  const money = (n: number | null) => fmtMoney(n, p?.storeCurrency ?? "USD");

  return (
    <Dialog open={open} title="Import advertising costs" onClose={close} wide>
      <ol className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-muted" aria-label="Steps">
        {["Upload file", "Select platform", "Map columns", "Preview expenses", "Confirm import"].map((s, i) => {
          const at = step === "file" ? (platform ? (file ? 2 : 1) : 0) : step === "preview" ? (blocked ? 2 : 4) : 5;
          return (
            <li key={s} className={i < at ? "text-good" : i === at ? "text-text" : ""} aria-current={i === at ? "step" : undefined}>
              {i + 1}. {s}
            </li>
          );
        })}
      </ol>

      {step === "file" && (
        <div className="space-y-5">
          <fieldset>
            <legend className="text-sm font-semibold">Which platform is the report from?</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {AD_IMPORT_PLATFORMS.map((pl) => (
                <label key={pl} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${platform === pl ? "border-accent bg-home-soft" : "border-home-line"}`}>
                  <input type="radio" name="ad-platform" value={pl} checked={platform === pl} onChange={() => setPlatform(pl)} data-testid={`ad-import-platform-${pl}`} />
                  <span>
                    <span className="font-medium">{AD_IMPORT_PLATFORM_LABEL[pl]}</span>
                    <span className="block text-xs text-muted">{pl === "meta" ? "Ads Manager → Reports → Export table data (CSV or Excel)" : "Reports → Campaigns → Download (CSV or Excel)"}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <p className="text-sm font-semibold">The report file</p>
            <p className="text-xs text-muted">CSV or Excel (.xlsx) both work. Break the report down by day for the best results. Any dates, up to 50,000 rows.</p>
            <label className="mt-2 flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-home-line p-6 text-center text-sm hover:bg-home-soft">
              <FileUp aria-hidden className="h-6 w-6 text-muted" />
              <span className="font-medium">{file ? file.name : "Choose a CSV or Excel file"}</span>
              <input type="file" accept={ACCEPTED_FILES}className="sr-only" onChange={(e) => void pick(e)} data-testid="ad-import-file" />
            </label>
            {fileError && <p className="mt-2 text-sm text-danger" role="alert">{fileError}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={close}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={!platform || !file} onClick={() => setStep("preview")} data-testid="ad-import-next">
              Next: check the file
            </button>
          </div>
        </div>
      )}

      {step === "preview" && (
        <div className="space-y-5" data-testid="ad-import-preview">
          {previewError && <Alert kind="error">{previewError}</Alert>}
          {!p && !previewError && <Skeleton lines={6} />}
          {p && (
            <>
              {p.missing.length > 0 && (
                <Alert kind="info">Choose which column holds the {p.missing.map((f) => IMPORT_FIELD_LABEL[f].toLowerCase()).join(" and the ")}: bizinsights couldn&apos;t find it by its name.</Alert>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <p className="text-muted">
                  {AD_IMPORT_PLATFORM_LABEL[p.platform]} · {p.fileName} · header on line {p.headerRow}
                </p>
                <button type="button" className="font-medium text-accent hover:underline" onClick={() => setShowColumns((v) => !v)}>
                  {showColumns ? "Hide columns" : "Change columns"}
                </button>
              </div>

              {showColumns && (
                <div className="grid gap-3 rounded-lg bg-home-soft p-4 sm:grid-cols-2" data-testid="ad-import-mapping">
                  {IMPORT_FIELDS.map((f) => (
                    <label key={f} className="text-sm">
                      <span className="font-medium">
                        {IMPORT_FIELD_LABEL[f]}
                        {REQUIRED_FIELDS.includes(f) && <span className="text-danger"> *</span>}
                      </span>
                      <select
                        className="input mt-1 w-full"
                        value={p.mapping[f] ?? ""}
                        onChange={(e) => setMapping({ ...p.mapping, ...mapping, [f]: e.target.value === "" ? null : Number(e.target.value) })}
                        data-testid={`ad-import-map-${f}`}
                      >
                        <option value="">Not in the file</option>
                        {p.headers.map((h, i) => (
                          <option key={i} value={i}>
                            {h || `Column ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              {p.missing.length === 0 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {(p.dateAmbiguous || dateFormat) && (
                    <label className="text-sm">
                      <span className="font-medium">How the file writes its dates</span>
                      <select className="input mt-1 w-full" value={dateFormat ?? ""} onChange={(e) => setDateFormat((e.target.value || null) as DateFormat | null)} data-testid="ad-import-date-format">
                        <option value="">Choose…</option>
                        {DATE_FORMATS.map((f) => (
                          <option key={f} value={f}>
                            {DATE_FORMAT_LABEL[f]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {p.mapping.currency === null && (
                    <label className="text-sm">
                      <span className="font-medium">The file&apos;s currency</span>
                      <input className="input mt-1 w-full uppercase" maxLength={3} value={currency ?? p.fileCurrency} onChange={(e) => setCurrency(e.target.value.toUpperCase() || null)} data-testid="ad-import-currency" />
                    </label>
                  )}
                </div>
              )}

              {p.currencies.length > 0 && (
                <div className="text-sm" data-testid="ad-import-currencies">
                  <p className="font-medium">Currencies</p>
                  <ul className="mt-1 space-y-2">
                    {p.currencies.map((c) => (
                      <li key={c.currency} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          {fmtMoney(c.spend, c.currency)} in {c.currency} ({c.rows} rows)
                        </span>
                        {c.currency === p.storeCurrency ? (
                          <span className="text-muted">your store&apos;s currency</span>
                        ) : (
                          <label className="inline-flex items-center gap-2">
                            <span className="text-muted">1 {c.currency} =</span>
                            <input
                              className="input h-8 w-28"
                              inputMode="decimal"
                              placeholder="rate"
                              value={rates[c.currency] ?? ""}
                              onChange={(e) => setRates({ ...rates, [c.currency]: e.target.value })}
                              aria-label={`Exchange rate from ${c.currency} to ${p.storeCurrency}`}
                              data-testid={`ad-import-rate-${c.currency}`}
                            />
                            <span className="text-muted">{p.storeCurrency}</span>
                            {c.amount !== null && <span>= {money(c.amount)}</span>}
                          </label>
                        )}
                      </li>
                    ))}
                  </ul>
                  {p.needsRates.length > 0 && <p className="mt-1 text-xs text-muted">Use the rate your card or bank charged, so the costs match what you paid. It is kept with every record.</p>}
                </div>
              )}

              {p.missing.length === 0 && (
                <>
                  <div className="grid grid-cols-2 gap-3" data-testid="ad-import-counts">
                    <MiniTile label="Ready to import" value={String(p.counts.ready + p.counts.awaitingRate)} note={p.from ? daysOf({ day: p.from, endDay: p.to !== p.from ? p.to : null }) : undefined} />
                    <MiniTile label="Total" value={p.total === null ? null : money(p.total)} note={p.revenue !== null ? `${money(p.revenue)} attributed revenue` : undefined} />
                    <MiniTile label="Left out on purpose" value={String(p.counts.skipped)} note={p.counts.alreadyImported ? `${p.counts.alreadyImported} already imported, unchanged` : "Totals, no spend, duplicates"} />
                    <MiniTile label="Rows with errors" value={String(p.counts.invalid)} note={p.counts.invalid ? "Not imported: see below" : "None"} />
                  </div>

                  {(p.counts.updated > 0 || p.counts.removed > 0 || p.counts.alreadyImported > 0 || p.counts.notInFile > 0) && (
                    <div className="rounded-lg border border-home-line p-3 text-sm" data-testid="ad-import-sync">
                      <p className="font-medium">Compared with what you imported before</p>
                      <ul className="mt-1 space-y-0.5 text-muted">
                        <li>{p.counts.new} new row{p.counts.new === 1 ? "" : "s"} added</li>
                        <li>{p.counts.updated} row{p.counts.updated === 1 ? "" : "s"} with a changed amount: the new amount replaces the old one</li>
                        <li>{p.counts.alreadyImported} row{p.counts.alreadyImported === 1 ? "" : "s"} unchanged: left as they are</li>
                        {p.counts.removed > 0 && <li>{p.counts.removed} earlier record{p.counts.removed === 1 ? "" : "s"} taken to 0</li>}
                      </ul>
                      {p.netChange !== null && (
                        <p className="mt-2 font-medium" data-testid="ad-import-net-change">
                          Imported ad spend {p.netChange === 0 ? "stays the same" : `${p.netChange > 0 ? "goes up" : "goes down"} by ${money(Math.abs(p.netChange))}`}
                        </p>
                      )}
                      {p.counts.editedOverwritten > 0 && (
                        <p className="mt-1 text-xs text-muted">
                          {p.counts.editedOverwritten} of these record{p.counts.editedOverwritten === 1 ? " was" : "s were"} changed by hand: the file&apos;s amounts replace those changes.
                        </p>
                      )}
                    </div>
                  )}

                  {(p.counts.notInFile > 0 || p.replace) && (
                    <label className="flex items-start gap-2 rounded-lg border border-home-line p-3 text-sm">
                      <input type="checkbox" className="mt-0.5" checked={replace} onChange={(e) => setReplace(e.target.checked)} data-testid="ad-import-replace" />
                      <span>
                        <span className="font-medium">Replace earlier rows on these dates</span>
                        <span className="block text-muted">
                          {p.counts.notInFile} earlier record{p.counts.notInFile === 1 ? "" : "s"} on this file&apos;s dates {p.counts.notInFile === 1 ? "isn't" : "aren't"} in it. Tick this when the file is a complete,
                          newer export of those dates: they are taken to 0. Leave it when the file covers only some campaigns.
                        </span>
                      </span>
                    </label>
                  )}

                  {p.removals.length > 0 && (p.counts.removed > 0 || replace) && (
                    <details className="rounded-lg border border-home-line" data-testid="ad-import-removals">
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Records taken to 0 ({p.counts.removed})</summary>
                      <ul className="max-h-48 divide-y divide-home-line overflow-y-auto text-sm">
                        {p.removals.map((r, i) => (
                          <li key={`${r.day}-${r.campaign}-${i}`} className="flex gap-3 px-3 py-1.5">
                            <span className="w-28 shrink-0 text-muted">{daysOf(r)}</span>
                            <span className="min-w-0 flex-1 truncate">{r.campaign}</span>
                            <span className="tabular-nums text-muted line-through">{money(r.was)}</span>
                            <span className="w-28 shrink-0 text-xs text-muted">{r.reason === "no_spend" ? `Line ${r.line}: nothing spent` : "Not in this file"}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <details className="text-xs text-muted">
                    <summary className="cursor-pointer">How uploads are matched with earlier imports</summary>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {RECONCILE_RULES.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </details>

                  {p.warnings.sameFile && (
                    <Alert kind="info">
                      You imported this same file on {new Date(p.warnings.sameFile.importedAt).toLocaleDateString()} ({p.warnings.sameFile.fileName}). Rows already imported are left out, so nothing is counted twice.
                    </Alert>
                  )}
                  {p.warnings.coveredByConnection > 0 && (
                    <Alert kind="info">
                      {p.warnings.coveredByConnection} row{p.warnings.coveredByConnection === 1 ? " falls" : "s fall"} on days your connected {AD_IMPORT_PLATFORM_LABEL[p.platform]} account already reports. Those days count the
                      account&apos;s spend, not the file&apos;s, so they aren&apos;t counted twice.
                    </Alert>
                  )}
                  {p.warnings.manualAdCosts.length > 0 && (
                    <Alert kind="info">
                      Your expenses already have advertising costs over these dates ({p.warnings.manualAdCosts.map((e) => e.name).join(", ")}). If they are the same spend, remove them after importing so it isn&apos;t counted twice.
                    </Alert>
                  )}

                  {p.problems.length > 0 && (
                    <details className="rounded-lg border border-home-line" open={p.counts.invalid > 0} data-testid="ad-import-problems">
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                        Rows not imported ({p.counts.invalid + p.counts.skipped}){p.counts.invalid + p.counts.skipped > p.problems.length ? `: the first ${p.problems.length}` : ""}
                      </summary>
                      <ul className="max-h-56 divide-y divide-home-line overflow-y-auto text-sm">
                        {p.problems.map((r) => (
                          <li key={r.line} className="flex gap-3 px-3 py-1.5">
                            <span className="w-16 shrink-0 text-muted tabular-nums">Line {r.line}</span>
                            <span>{r.problems.map((x) => ROW_PROBLEM_WORDS[x]).join(" ")}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {p.sample.length > 0 && (
                    <div className="overflow-x-auto">
                      <p className="mb-1 text-sm font-medium">
                        Preview{p.counts.ready > p.sample.length ? ` (the first ${p.sample.length} of ${p.counts.ready})` : ""}
                      </p>
                      <table className="w-full text-sm">
                        <thead className="bg-home-soft text-left text-xs text-muted">
                          <tr>
                            <th className="px-3 py-2 font-medium">Date</th>
                            <th className="px-3 py-2 font-medium">Campaign</th>
                            <th className="px-3 py-2 text-right font-medium">Spent</th>
                            <th className="px-3 py-2 text-right font-medium">In {p.storeCurrency}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {p.sample.map((r) => (
                            <tr key={r.line} className="border-t border-home-line">
                              <td className="px-3 py-1.5 whitespace-nowrap">{daysOf(r)}</td>
                              <td className="px-3 py-1.5">
                                {r.campaign}
                                {(r.adSet || r.account) && <span className="block text-xs text-muted">{[r.account, r.adSet].filter(Boolean).join(" · ")}</span>}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">{r.spend === null ? "—" : fmtMoney(r.spend, r.currency ?? p.storeCurrency)}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {money(r.amount)}
                                {r.change === "updated" && r.was !== null && <span className="block text-xs text-muted">was {money(r.was)}</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-secondary" onClick={() => setStep("file")} disabled={busy === "import"}>
              Back
            </button>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={close} disabled={busy === "import"}>
                Cancel
              </button>
              <button type="button" className="btn-primary" disabled={blocked || busy === "import"} onClick={() => void confirm()} data-testid="ad-import-confirm">
                {busy === "import"
                  ? "Importing…"
                  : p && p.counts.ready > 0 && p.total !== null && p.counts.updated === 0 && p.counts.removed === 0
                    ? `Import ${p.counts.ready} row${p.counts.ready === 1 ? "" : "s"} (${money(p.total)})`
                    : p && changes > 0
                      ? `Apply ${changes} change${changes === 1 ? "" : "s"}`
                      : "Nothing to change"}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <div className="space-y-4" data-testid="ad-import-done">
          <Alert kind="success">
            Imported {result.rowsImported} row{result.rowsImported === 1 ? "" : "s"} of {AD_IMPORT_PLATFORM_LABEL[result.platform]} spend: {fmtMoney(result.totalAmount, result.currency)} from {daysOf({ day: result.firstDay, endDay: result.lastDay !== result.firstDay ? result.lastDay : null })}.
            {result.rowsUpdated > 0 && ` ${result.rowsUpdated} of them updated amounts imported before.`}
            {result.rowsRemoved > 0 && ` ${result.rowsRemoved} earlier record${result.rowsRemoved === 1 ? " was" : "s were"} taken to 0.`}
            {result.rowsSkipped + result.rowsInvalid > 0 && ` ${result.rowsSkipped + result.rowsInvalid} row${result.rowsSkipped + result.rowsInvalid === 1 ? " was" : "s were"} left out, each for the reason the preview gave.`}
          </Alert>
          <p className="text-sm text-muted">Your expenses, profit and the dashboard have already updated: pages open in other tabs follow by themselves. You can see every record, change or remove one, or roll the whole import back from the import history.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={reset}>
              Import another file
            </button>
            <button type="button" className="btn-primary" onClick={close} data-testid="ad-import-finish">
              View updated dashboard
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

const PAGE = 50;

/** Imported records, a page at a time, each changed or removed by hand. */
function RecordsDialog({ open, title, importId, base, currency, canManage, onClose, onChanged }: { open: boolean; title: string; importId: string | null; base: string; currency: string; canManage: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<{ r: RecordItem; spend: string; day: string; campaign: string } | null>(null);
  const [remove, setRemove] = useState<RecordItem | null>(null);
  const { busy, run } = useAction();
  const list = useApi<{ records: RecordItem[]; total: number }>(open ? `${base}/ad-cost-imports/records?page=${page}&pageSize=${PAGE}${importId ? `&importId=${encodeURIComponent(importId)}` : ""}` : null);
  useEffect(() => setPage(0), [importId, open]);
  const after = async () => {
    await list.reload();
    await onChanged();
  };

  return (
    <Dialog open={open} title={title} onClose={onClose} wide>
      {list.error && <LoadError what="the imported records" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />}
      {!list.data && !list.error && <Skeleton lines={6} />}
      {list.data && (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="ad-import-records">
              <thead className="bg-home-soft text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Campaign</th>
                  <th className="px-3 py-2 text-right font-medium">Spent</th>
                  <th className="px-3 py-2 text-right font-medium">In {currency}</th>
                  {canManage && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {list.data.records.map((r) => (
                  <tr key={r.id} className="border-t border-home-line">
                    <td className="px-3 py-1.5 whitespace-nowrap">{daysOf(r)}</td>
                    <td className="px-3 py-1.5">
                      {r.campaign}
                      <span className="block text-xs text-muted">{[AD_IMPORT_PLATFORM_LABEL[r.platform], r.account, r.adSet, r.edited ? "changed by hand" : null].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(r.spend, r.currency)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums" title={r.rate !== 1 ? `at ${r.rate}` : undefined}>
                      {fmtMoney(r.amount, currency)}
                    </td>
                    {canManage && (
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">
                        <button type="button" className="rounded p-1 text-muted hover:bg-home-soft hover:text-text" aria-label={`Change ${r.campaign} on ${r.day}`} onClick={() => setEdit({ r, spend: String(r.spend), day: r.day, campaign: r.campaign })}>
                          <Pencil aria-hidden className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded p-1 text-muted hover:bg-home-soft hover:text-danger" aria-label={`Remove ${r.campaign} on ${r.day}`} onClick={() => setRemove(r)}>
                          <Trash2 aria-hidden className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.data.total > PAGE && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">
                {page * PAGE + 1}–{Math.min((page + 1) * PAGE, list.data.total)} of {list.data.total}
              </span>
              <span className="flex gap-2">
                <button type="button" className="btn-secondary h-8 px-3" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <button type="button" className="btn-secondary h-8 px-3" disabled={(page + 1) * PAGE >= list.data.total} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </span>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!edit}
        title="Change this record"
        confirmLabel="Save"
        busy={busy === "edit"}
        onCancel={() => setEdit(null)}
        onConfirm={async () => {
          const e = edit!;
          const spend = Number(e.spend.replace(",", "."));
          const body: Record<string, unknown> = {};
          if (spend !== e.r.spend) body.spend = spend;
          if (e.day !== e.r.day) body.day = e.day;
          if (e.campaign.trim() !== e.r.campaign) body.campaign = e.campaign.trim();
          if (!Object.keys(body).length) return setEdit(null);
          const ok = await run("edit", "change the record", async () => {
            await api(`${base}/ad-cost-imports/records/${e.r.id}`, { method: "PATCH", body });
            return "Record changed.";
          });
          if (ok) {
            setEdit(null);
            await after();
          }
        }}
      >
        {edit && (
          <div className="grid gap-3 text-text sm:grid-cols-2">
            <label className="text-sm">
              <span className="font-medium">Date</span>
              <input type="date" className="input mt-1 w-full" value={edit.day} onChange={(e) => setEdit({ ...edit, day: e.target.value })} />
            </label>
            <label className="text-sm">
              <span className="font-medium">Amount spent ({edit.r.currency})</span>
              <input className="input mt-1 w-full" inputMode="decimal" value={edit.spend} onChange={(e) => setEdit({ ...edit, spend: e.target.value })} />
            </label>
            <label className="text-sm sm:col-span-2">
              <span className="font-medium">Campaign</span>
              <input className="input mt-1 w-full" value={edit.campaign} maxLength={200} onChange={(e) => setEdit({ ...edit, campaign: e.target.value })} />
            </label>
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!remove}
        title="Remove this record?"
        confirmLabel="Remove"
        danger
        busy={busy === "remove"}
        onCancel={() => setRemove(null)}
        onConfirm={async () => {
          const r = remove!;
          const ok = await run("remove", "remove the record", async () => {
            await api(`${base}/ad-cost-imports/records/${r.id}`, { method: "DELETE" });
            return "Record removed.";
          });
          if (ok) {
            setRemove(null);
            await after();
          }
        }}
      >
        {remove && (
          <p>
            {remove.campaign} on {daysOf(remove)} ({fmtMoney(remove.spend, remove.currency)}) is taken out of your expenses and profit.
          </p>
        )}
      </ConfirmDialog>
    </Dialog>
  );
}
