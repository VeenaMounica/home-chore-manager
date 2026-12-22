import {
  applyCompletion,
  dueStatus,
  postpone as postponeSchedule,
  skipCycle,
  sortByUrgency,
  type LocalDate,
  type ScheduleState,
} from "@homechore/core";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { LayoutAnimation } from "react-native";
import { useSession } from "../session";
import { ApiRequestError, apiRequest } from "./client";
import type {
  ChoreDto,
  ChoreInput,
  ChoresResponse,
  CompleteResponse,
  CompletionDto,
  Household,
  MeResponse,
  StatsResponse,
  Device,
  Invite,
  JoinCode,
} from "./types";

export const keys = {
  me: ["me"] as const,
  chores: ["chores"] as const,
  history: (id: string) => ["history", id] as const,
  stats: ["stats"] as const,
  devices: ["devices"] as const,
};

/** Bound API caller. A 401 means the token was revoked, so it disconnects. */
export function useApi() {
  const { session, disconnect } = useSession();
  return useCallback(
    async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      if (!session) throw new ApiRequestError(401, "unauthorized", "Not connected");
      try {
        return await apiRequest<T>(session, method, path, body);
      } catch (err) {
        if (err instanceof ApiRequestError && err.isUnauthorized) void disconnect();
        throw err;
      }
    },
    [session, disconnect],
  );
}

// ── Queries ─────────────────────────────────────────────────────────────────

export function useMe() {
  const api = useApi();
  const { session } = useSession();
  return useQuery({ queryKey: keys.me, queryFn: () => api<MeResponse>("GET", "/api/me"), enabled: !!session });
}

export function useChores() {
  const api = useApi();
  const { session } = useSession();
  return useQuery({
    queryKey: keys.chores,
    queryFn: () => api<ChoresResponse>("GET", "/api/chores?include=inactive"),
    enabled: !!session,
  });
}

export function useChore(id: string) {
  const { data, ...rest } = useChores();
  return { ...rest, data: data?.chores.find((c) => c.id === id), today: data?.today };
}

/** Household stats for the last `days` days (7, 30 or 90). */
export function useStats(days: 7 | 30 | 90) {
  const api = useApi();
  const { session } = useSession();
  return useQuery({
    queryKey: [...keys.stats, days],
    queryFn: () => api<StatsResponse>("GET", `/api/stats?days=${days}`),
    enabled: !!session,
  });
}

export function useHistory(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.history(id),
    queryFn: () => api<{ completions: CompletionDto[] }>("GET", `/api/chores/${id}/completions?limit=50`),
  });
}

// ── Cache helpers ───────────────────────────────────────────────────────────

function animateNext() {
  LayoutAnimation.configureNext(LayoutAnimation.create(220, "easeInEaseOut", "opacity"));
}

function putChore(qc: QueryClient, chore: ChoreDto) {
  qc.setQueryData<ChoresResponse>(keys.chores, (prev) => {
    if (!prev) return prev;
    const exists = prev.chores.some((c) => c.id === chore.id);
    const chores = exists ? prev.chores.map((c) => (c.id === chore.id ? chore : c)) : [...prev.chores, chore];
    return { ...prev, chores: sortByUrgency(chores) };
  });
}

/** Optimistically applies a schedule change; returns a rollback function. */
async function optimistic(
  qc: QueryClient,
  id: string,
  change: (state: ScheduleState, chore: ChoreDto, today: LocalDate) => ScheduleState,
) {
  await qc.cancelQueries({ queryKey: keys.chores });
  const previous = qc.getQueryData<ChoresResponse>(keys.chores);
  const chore = previous?.chores.find((c) => c.id === id);
  if (previous && chore) {
    const next = change({ nextDueDate: chore.nextDueDate, lastCompletedOn: chore.lastCompletedOn }, chore, previous.today);
    animateNext();
    putChore(qc, { ...chore, ...next, status: dueStatus(next.nextDueDate, previous.today) });
  }
  return () => {
    if (previous) qc.setQueryData(keys.chores, previous);
  };
}

function settle(qc: QueryClient, id?: string) {
  void qc.invalidateQueries({ queryKey: keys.chores });
  void qc.invalidateQueries({ queryKey: keys.stats });
  if (id) void qc.invalidateQueries({ queryKey: keys.history(id) });
}

// ── Mutations ───────────────────────────────────────────────────────────────

export function useCompleteChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, completedOn }: { id: string; completedOn?: LocalDate }) =>
      api<CompleteResponse>("POST", `/api/chores/${id}/complete`, completedOn ? { completedOn } : {}),
    onMutate: ({ id, completedOn }) =>
      optimistic(qc, id, (state, chore, today) =>
        applyCompletion(state, chore.interval, completedOn ?? today, today),
      ),
    onError: (_err, _vars, rollback) => rollback?.(),
    onSuccess: (res) => putChore(qc, res.chore),
    onSettled: (_res, _err, { id }) => settle(qc, id),
  });
}

export function useUndoCompletion() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ completionId }: { completionId: string; choreId: string }) =>
      api<{ chore: ChoreDto }>("DELETE", `/api/completions/${completionId}`),
    onSuccess: (res) => {
      animateNext();
      putChore(qc, res.chore);
    },
    onSettled: (_res, _err, { choreId }) => settle(qc, choreId),
  });
}

export function useSkipChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api<{ chore: ChoreDto }>("POST", `/api/chores/${id}/skip`),
    onMutate: ({ id }) => optimistic(qc, id, (state, chore, today) => skipCycle(state, chore.interval, today)),
    onError: (_err, _vars, rollback) => rollback?.(),
    onSuccess: (res) => putChore(qc, res.chore),
    onSettled: () => settle(qc),
  });
}

export function usePostponeChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, days }: { id: string; days: number }) =>
      api<{ chore: ChoreDto }>("POST", `/api/chores/${id}/postpone`, { days }),
    onMutate: ({ id, days }) => optimistic(qc, id, (state, _chore, today) => postponeSchedule(state, days, today)),
    onError: (_err, _vars, rollback) => rollback?.(),
    onSuccess: (res) => putChore(qc, res.chore),
    onSettled: () => settle(qc),
  });
}

export function useCreateChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ChoreInput & { lastDoneOn?: LocalDate; firstDueOn?: LocalDate }) =>
      api<{ chore: ChoreDto }>("POST", "/api/chores", body),
    onSuccess: (res) => putChore(qc, res.chore),
    onSettled: () => settle(qc),
  });
}

export type ChorePatch = Partial<ChoreInput> & { isActive?: boolean; nextDueDate?: LocalDate };

export function useUpdateChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ChorePatch }) =>
      api<{ chore: ChoreDto }>("PATCH", `/api/chores/${id}`, patch),
    onSuccess: (res) => putChore(qc, res.chore),
    onSettled: (_res, _err, { id }) => settle(qc, id),
  });
}

export function useDeleteChore() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api<null>("DELETE", `/api/chores/${id}`),
    onSuccess: (_res, { id }) =>
      qc.setQueryData<ChoresResponse>(keys.chores, (prev) =>
        prev ? { ...prev, chores: prev.chores.filter((c) => c.id !== id) } : prev,
      ),
    onSettled: () => settle(qc),
  });
}

export function useUpdateHousehold() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Pick<Household, "name" | "timezone" | "digestHour" | "weeklyDigestDow">>) =>
      api<{ household: Household }>("PATCH", "/api/household", patch),
    onSuccess: (res) =>
      qc.setQueryData<MeResponse>(keys.me, (prev) => (prev ? { ...prev, household: res.household } : prev)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.me });
      void qc.invalidateQueries({ queryKey: keys.chores });
    },
  });
}

/** The caller's own settings (digest email on/off). */
export function useUpdateMe() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { emailDigest?: boolean; displayName?: string }) => api<MeResponse>("PATCH", "/api/me", patch),
    onSuccess: (me) => qc.setQueryData(keys.me, me),
  });
}

/** Sends the morning push to this user's phones now. */
export function useTestPush() {
  const api = useApi();
  return useMutation({ mutationFn: () => api<{ devices: number; title: string }>("POST", "/api/push/test") });
}

// ── Devices and invites ─────────────────────────────────────────────────────

export function useDevices() {
  const api = useApi();
  return useQuery({ queryKey: keys.devices, queryFn: () => api<{ devices: Device[] }>("GET", "/api/auth/devices") });
}

export function useRemoveDevice() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<null>("DELETE", `/api/auth/devices/${id}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.devices }),
  });
}

/** A code that signs another device in as you (10 minutes). */
export function usePairCode() {
  const api = useApi();
  return useMutation({ mutationFn: () => api<JoinCode>("POST", "/api/auth/pair") });
}

/** An invite for an existing member (`userId`) or a new person (owner only). */
export function useInvite() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { userId: string } | { email: string; displayName: string }) => api<Invite>("POST", "/api/invites", body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.me }),
  });
}
