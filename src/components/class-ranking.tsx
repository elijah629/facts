"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  CLASS_RANK_CONSENT_VERSION,
  type ClassRank,
  type ClassRankResponse,
} from "@/lib/gradebook/class-rank-projection";
import { useReport } from "@/lib/report/store";
import { Button } from "./ui/button";

const endpoint = "/api/grades/class-rank";

export function useClassRanking(enabled = true) {
  const lastUpdated = useReport((state) => state.lastUpdated);
  const [data, setData] = useState<ClassRankResponse>();
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => {
    setData(undefined);
    setError(false);
    setVersion((n) => n + 1);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Re-read after a gradebook sync or a settings change.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Rank unavailable");
        const result = (await response.json()) as ClassRankResponse;
        if (!controller.signal.aborted) {
          setError(false);
          setData(result);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setError(true);
        }
      });
    return () => controller.abort();
  }, [lastUpdated, enabled, version]);
  return { data: enabled ? data : undefined, error, reload };
}

export function ClassRankBadge({ standing }: { standing: ClassRank }) {
  return (
    <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums">
      {standing.tied ? "Tied " : ""}#{standing.rank} of {standing.total}
      {standing.total === 1 ? " · Only participant" : ""}
    </span>
  );
}

export function ClassRankingPreferences() {
  const { data, error, reload } = useClassRanking();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const optedIn = data && data.status !== "off";

  async function change(enabled: boolean) {
    setPending(true);
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          enabled,
          consentVersion: CLASS_RANK_CONSENT_VERSION,
        }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          setNotice(
            "Sync a recent FACTS report with graded classes before joining.",
          );
          return;
        }
        throw new Error("Could not save");
      }
      reload();
      setNotice(
        enabled ? "You joined class rankings." : "You left class rankings.",
      );
    } catch {
      setNotice("Couldn’t save your choice. Please try again.");
    } finally {
      setPending(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText("https://facts.eli.best/");
      setNotice("Copied the FACTS link.");
    } catch {
      setNotice("Share this link: https://facts.eli.best/");
    }
  }

  return (
    <section
      id="class-ranking"
      aria-labelledby="class-ranking-title"
      className="scroll-mt-4 space-y-3 rounded-xl border p-4"
    >
      <h2 id="class-ranking-title" className="font-semibold">
        Class rank by period
      </h2>
      <p className="text-sm text-muted-foreground">
        Opt in to compare your current course percentages with students in the
        same class, period, and term. No one sees your name or individual grades
        through rankings. This is not an official school rank.
      </p>
      {data && (
        <p className="text-sm text-muted-foreground">
          Ranks include only students who opted in and synced in the past{" "}
          {data.freshDays} days, even in very small groups. In a small group,
          classmates may be able to infer who scored higher. Joining covers all
          eligible classes this term. You can leave any time.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {data ? (
          <Button
            disabled={pending || (!optedIn && !data.eligible)}
            variant={optedIn ? "outline" : "default"}
            onClick={() => void change(!optedIn)}
          >
            {pending
              ? "Saving…"
              : optedIn
                ? "Leave class rankings"
                : "Join class rankings"}
          </Button>
        ) : error ? (
          <Button variant="outline" onClick={reload}>
            Retry
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">
            Loading ranking settings…
          </span>
        )}
        {optedIn && (
          <Button variant="outline" onClick={() => void copyInvite()}>
            Copy invite link
          </Button>
        )}
      </div>
      {data && !data.eligible && (
        <p className="text-sm text-muted-foreground">
          <Link href="/" className="underline underline-offset-2">
            Open your gradebook
          </Link>{" "}
          to sync your own FACTS report with your Garces school account.
        </p>
      )}
      {error && (
        <p className="text-sm text-muted-foreground">
          Ranking settings are temporarily unavailable.
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </section>
  );
}
