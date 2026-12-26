import { Response } from 'express';
import { logger } from '../../utils/logger.js';

interface SSEClient {
  id: string;
  requestId: string;
  res: Response;
}

interface BufferedSSEEvent {
  id: number;
  serialized: string;
}

const HEARTBEAT_INTERVAL_MS = 15_000;
const RING_BUFFER_SIZE = 25;

/**
 * Server-Sent Events (SSE) Manager (Self-Contained & In-Memory)
 * Directly streams real-time wave progression and donor response events to connected HTTP clients,
 * with proxy heartbeats and Last-Event-ID replay from a bounded per-request ring buffer.
 */
class SSEManager {
  private clients: Map<string, SSEClient> = new Map();
  private eventBuffers: Map<string, BufferedSSEEvent[]> = new Map();
  private requestSeqCounters: Map<string, number> = new Map();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer || this.clients.size === 0) return;

    this.heartbeatTimer = setInterval(() => {
      if (this.clients.size === 0) {
        this.stopHeartbeat();
        return;
      }

      for (const client of Array.from(this.clients.values())) {
        try {
          client.res.write(': ping\n\n');
        } catch (err) {
          logger.error(`[SSEManager] Heartbeat failed for client ${client.id}`, err);
          this.removeClient(client.id);
        }
      }
    }, HEARTBEAT_INTERVAL_MS);

    this.heartbeatTimer.unref();
  }

  /**
   * Stop the 15-second SSE heartbeat interval (called during graceful shutdown).
   */
  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * Close all open SSE streams during graceful server shutdown.
   */
  closeAllClients(): void {
    this.stopHeartbeat();
    for (const client of Array.from(this.clients.values())) {
      try {
        client.res.end();
      } catch {
        // Ignore stream close errors during shutdown
      }
      this.clients.delete(client.id);
    }
  }

  /**
   * Register a new client connection for a specific request ID and replay any missed events
   * when Last-Event-ID is provided.
   */
  addClient(clientId: string, requestId: string, res: Response, lastEventId?: string): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no' // Stop reverse proxies (such as Render's) from buffering the stream
    });

    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', timestamp: new Date() })}\n\n`);

    const parsedLastId =
      lastEventId !== undefined && lastEventId.trim() !== '' ? Number(lastEventId) : NaN;

    if (Number.isFinite(parsedLastId)) {
      const buffered = this.eventBuffers.get(requestId) || [];
      for (const evt of buffered) {
        if (evt.id > parsedLastId) {
          res.write(`id: ${evt.id}\ndata: ${evt.serialized}\n\n`);
        }
      }
    }

    this.clients.set(clientId, { id: clientId, requestId, res });
    this.ensureHeartbeat();

    // Remove client upon disconnection
    res.on('close', () => {
      this.removeClient(clientId);
    });
  }

  removeClient(clientId: string): void {
    this.clients.delete(clientId);
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  /**
   * Broadcast an event with a monotonic numeric ID to all clients tracking this request
   * and store it in the bounded per-request ring buffer for reconnect replay.
   */
  broadcastToRequest(requestId: string, data: { type: string; payload: any }): void {
    const seq = (this.requestSeqCounters.get(requestId) ?? 0) + 1;
    this.requestSeqCounters.set(requestId, seq);

    const serialized = JSON.stringify(data);
    const buffer = this.eventBuffers.get(requestId) ?? [];
    buffer.push({ id: seq, serialized });
    if (buffer.length > RING_BUFFER_SIZE) {
      buffer.shift();
    }
    this.eventBuffers.set(requestId, buffer);

    const message = `id: ${seq}\ndata: ${serialized}\n\n`;

    for (const client of Array.from(this.clients.values())) {
      if (client.requestId === requestId) {
        try {
          client.res.write(message);
        } catch (err) {
          logger.error(`[SSEManager] Failed to push SSE message to client ${client.id}`, err);
          this.removeClient(client.id);
        }
      }
    }
  }

  getActiveClientCount(requestId?: string): number {
    if (!requestId) return this.clients.size;
    let count = 0;
    for (const client of this.clients.values()) {
      if (client.requestId === requestId) count++;
    }
    return count;
  }
}

export const sseManager = new SSEManager();

export function stopHeartbeat(): void {
  sseManager.stopHeartbeat();
}
