export type Ingest = 'checking' | 'live' | 'waiting' | 'inactive' | 'bad' | 'ended' | 'unknown';
type Broadcast = { status?: {lifeCycleStatus?: string}; contentDetails?: {boundStreamId?: string} };
type Stream = { status?: {streamStatus?: string; healthStatus?: {status?: string}} };

// RTMP accepted and YouTube publishing are independent. Always resolve the
// stream bound to THIS broadcast, never the channel's first live video.
export async function checkIngest(id: string, token: string, signal: AbortSignal, request = fetch): Promise<Ingest> {
  const read = async <T>(resource: string, part: string, target: string): Promise<T | undefined> => {
    const response = await request('https://www.googleapis.com/youtube/v3/' + resource +
      '?part=' + part + '&id=' + encodeURIComponent(target), { signal, headers: {Authorization: 'Bearer ' + token} });
    if (!response.ok) throw new Error('YouTube status ' + response.status);
    const data = await response.json() as {items?: T[]};
    return data.items?.[0];
  };
  const broadcast = await read<Broadcast>('liveBroadcasts', 'status,contentDetails', id);
  const life = broadcast?.status?.lifeCycleStatus;
  if (life === 'complete' || life === 'revoked') return 'ended';
  const bound = broadcast?.contentDetails?.boundStreamId;
  if (!bound || !life) return 'unknown';
  const stream = await read<Stream>('liveStreams', 'status', bound);
  const status = stream?.status?.streamStatus;
  const health = stream?.status?.healthStatus?.status;
  if (status === 'inactive' || status === 'ready') return 'inactive';
  if (status !== 'active') return 'unknown';
  if (health === 'bad') return 'bad';
  if (life !== 'live') return 'waiting';
  return health === 'good' || health === 'ok' ? 'live' : 'unknown';
}

export const ingestLabel: Record<Ingest,string> = {
  checking: 'YT checking', live: 'YT LIVE', waiting: 'YT starting',
  inactive: 'YT no input', bad: 'YT poor feed', ended: 'YT ended', unknown: 'YT unverified',
};

// Long matches can outlive the Google session. Only retry authentication,
// never a quota failure, and never revive an abandoned transport.
export async function probeYouTube(
  id: string, getToken: (forceRefresh?: boolean) => Promise<string>,
  signal: AbortSignal, request = fetch,
): Promise<Ingest> {
  for (const force of [false, true]) {
    if (signal.aborted) return 'unknown';
    try {
      const token = await getToken(force);
      if (signal.aborted) return 'unknown';
      return await checkIngest(id, token, signal, request);
    } catch (error) {
      if (force || !(error instanceof Error) || error.message !== 'YouTube status 401') return 'unknown';
    }
  }
  return 'unknown';
}
