'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiErrorText } from '@/lib/api/client';
import type { HomeContext } from '@/lib/home/context';
import { teamConnectionsKey } from '@/lib/spaces/client-cache';
import type { TeamConnectionView } from '@/lib/spaces/router';
import { trpc, trpcClient } from '@/lib/trpc/client';

/**
 * This Home's own color (src/lib/home/home-color.ts): My Ri's at home, the
 * team's in a team. The pick shows at once and goes back if it isn't saved.
 */
export function useSetHomeColor() {
  const qc = useQueryClient();
  const key = trpc.homeContext.queryKey();
  return useMutation({
    mutationFn: (color: string | null) => trpcClient.setHomeColor.mutate({ color }),
    onMutate: async (color) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<HomeContext>(key);
      if (previous) qc.setQueryData<HomeContext>(key, { ...previous, home: { ...previous.home, color } });
      return { previous };
    },
    onError: (error, _color, context) => {
      if (context?.previous) qc.setQueryData(key, context.previous);
      toast.error('Could not save the color', { description: apiErrorText(error) });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
}

/** This person's own color for a team in My Ri, over the team's. Null follows the team's. */
export function useSetTeamColor() {
  const qc = useQueryClient();
  const key = teamConnectionsKey();
  return useMutation({
    mutationFn: (input: { id: string; color: string | null }) => trpcClient.spaces.setColor.mutate(input),
    onMutate: async ({ id, color }) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<TeamConnectionView[]>(key);
      if (previous) qc.setQueryData<TeamConnectionView[]>(key, previous.map((team) => (team.id === id ? { ...team, colorOverride: color } : team)));
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) qc.setQueryData(key, context.previous);
      toast.error('Could not save the color', { description: apiErrorText(error) });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
}
