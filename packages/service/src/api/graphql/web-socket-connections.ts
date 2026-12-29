import { Injectable } from '@nestjs/common';
import type WebSocket from 'ws';
import { TRY_AGAIN_LATER_CLOSE_CODE } from './graphql.constants';

@Injectable()
export class WebSocketConnections {
  private readonly sockets = new Set<WebSocket>();

  add(socket: WebSocket): void {
    this.sockets.add(socket);
  }

  remove(socket: WebSocket): void {
    this.sockets.delete(socket);
  }

  closeAll(closeReason: string): void {
    for (const socket of this.sockets) socket.close(TRY_AGAIN_LATER_CLOSE_CODE, closeReason);
  }
}
