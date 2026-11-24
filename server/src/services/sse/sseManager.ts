import { Response } from 'express';

interface SSEClient {
  id: string;
  requestId: string;
  res: Response;
}

/**
 * Server-Sent Events (SSE) Manager (Self-Contained & In-Memory)
 * Directly streams real-time wave progression and donor response events to connected HTTP clients.
 */
class SSEManager {
  private clients: Map<string, SSEClient> = new Map();

  /**
   * Register a new client connection for a specific request ID
   */
  addClient(clientId: string, requestId: string, res: Response): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no' // Prevent proxy buffering in Nginx / Caddy
    });

    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', timestamp: new Date() })}\n\n`);

    this.clients.set(clientId, { id: clientId, requestId, res });

    // Remove client upon disconnection
    res.on('close', () => {
      this.removeClient(clientId);
    });
  }

  removeClient(clientId: string): void {
    this.clients.delete(clientId);
  }

  /**
   * Broadcast an event to all clients actively tracking this request
   */
  broadcastToRequest(requestId: string, data: { type: string; payload: any }): void {
    const message = `data: ${JSON.stringify(data)}\n\n`;

    for (const client of this.clients.values()) {
      if (client.requestId === requestId) {
        try {
          client.res.write(message);
        } catch (err) {
          console.error(`[SSEManager] Failed to push SSE message to client ${client.id}:`, err);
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
