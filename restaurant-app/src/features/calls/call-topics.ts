import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';

/** Calls to "the restaurant" ring every staff device on the outlet's topic. */
export function useCallTopics(): [string | null] {
  const { current } = useCurrentRestaurant();
  return [current?.id ? `restaurant:${current.id}` : null];
}
