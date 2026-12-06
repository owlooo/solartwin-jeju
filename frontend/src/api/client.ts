import {
  PresetsResponse,
  PhysicalSimulationRequest,
  PhysicalSimulationResponse,
  MLCompareResponse,
  MonitorReplayResponse,
  AgentAnalyzeStreamRequest,
  SSEAgentEvent,
  ParcelSearchResponse,
  FeaturedParcelsResponse,
  ParcelPackRequest,
  ParcelPackResponse
} from '../types/api';

const API_BASE = '/api';

export async function fetchPresets(): Promise<PresetsResponse> {
  const res = await fetch(`${API_BASE}/presets`);
  if (!res.ok) {
    throw new Error(`Failed to fetch presets: ${res.statusText}`);
  }
  return res.json();
}

export async function searchParcels(
  query: string,
  limit: number = 10,
  signal?: AbortSignal
): Promise<ParcelSearchResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const res = await fetch(`${API_BASE}/parcels/search?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Parcel search failed: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchFeaturedParcels(): Promise<FeaturedParcelsResponse> {
  const res = await fetch(`${API_BASE}/parcels/featured`);
  if (!res.ok) {
    throw new Error(`Failed to fetch featured parcels: ${res.statusText}`);
  }
  return res.json();
}

export async function packParcel(
  pnu: string,
  req: ParcelPackRequest = {},
  signal?: AbortSignal
): Promise<ParcelPackResponse> {
  const res = await fetch(`${API_BASE}/parcels/${encodeURIComponent(pnu)}/pack`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Parcel packing failed: ${res.statusText}`);
  }
  return res.json();
}

export async function simulateDesign(
  req: PhysicalSimulationRequest
): Promise<PhysicalSimulationResponse> {
  const res = await fetch(`${API_BASE}/simulate/design`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req)
  });
  if (!res.ok) {
    throw new Error(`Simulation failed: ${res.statusText}`);
  }
  return res.json();
}

export async function getModelValidation(): Promise<MLCompareResponse> {
  const res = await fetch(`${API_BASE}/models/validation`);
  if (!res.ok) {
    throw new Error(`Failed to fetch model validation metrics: ${res.statusText}`);
  }
  return res.json();
}

export async function getMonitorReplay(
  targetDate: string = '2025-08-16'
): Promise<MonitorReplayResponse> {
  const res = await fetch(`${API_BASE}/monitor/replay?target_date=${encodeURIComponent(targetDate)}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch monitor replay: ${res.statusText}`);
  }
  return res.json();
}

export async function streamAgentWorkflow(
  req: AgentAnalyzeStreamRequest,
  onEvent: (event: SSEAgentEvent) => void,
  onError: (err: any) => void,
  onComplete: () => void
): Promise<() => void> {
  const controller = new AbortController();

  (async () => {
    try {
      const res = await fetch(`${API_BASE}/agents/analyze/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: controller.signal
      });

      if (!res.ok) {
        throw new Error(`Agent stream failed: ${res.statusText}`);
      }

      if (!res.body) {
        throw new Error('Response body is null');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const block of lines) {
          if (!block.trim()) continue;
          
          let eventType = 'message';
          let dataStr = '';

          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) {
              eventType = line.replace('event:', '').trim();
            } else if (line.startsWith('data:')) {
              dataStr = line.replace('data:', '').trim();
            }
          }

          if (dataStr) {
            try {
              const parsed = JSON.parse(dataStr);
              const resolvedType = parsed.event || eventType;
              const resolvedAgent = parsed.author || parsed.agent || 'system';
              const rawPayload =
                parsed.data !== undefined ? parsed.data : parsed.payload || parsed;
              const resolvedPayload =
                resolvedType === 'validation' &&
                rawPayload &&
                typeof rawPayload === 'object'
                  ? {
                      ...rawPayload,
                      validation_passed:
                        rawPayload.validation_passed ?? rawPayload.status === 'PASSED',
                    }
                  : rawPayload;
              onEvent({
                event_type: resolvedType as any,
                agent: resolvedAgent,
                payload: resolvedPayload,
                timestamp: parsed.timestamp || new Date().toISOString(),
              });
            } catch (e) {
              console.warn('Could not parse SSE JSON data:', dataStr, e);
            }
          }
        }
      }

      onComplete();
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        onError(err);
      }
    }
  })();

  return () => {
    controller.abort();
  };
}
