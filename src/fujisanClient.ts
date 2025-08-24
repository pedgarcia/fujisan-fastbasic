import * as net from 'net';
import { EventEmitter } from 'events';

export interface FujisanResponse {
    type: 'response' | 'event';
    status?: 'success' | 'error';
    id?: string;
    result?: any;
    error?: string;
    event?: string;
    data?: any;
}

export interface FujisanCommand {
    command: string;
    id?: string;
    params?: any;
}

export class FujisanClient extends EventEmitter {
    private client: net.Socket | null = null;
    private connected: boolean = false;
    private requestId: number = 0;
    private pendingRequests: Map<string, (response: FujisanResponse) => void> = new Map();
    private buffer: string = '';

    constructor(private host: string = 'localhost', private port: number = 6502) {
        super();
    }

    public async connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.client = new net.Socket();
            
            this.client.connect(this.port, this.host, () => {
                this.connected = true;
                this.emit('connected');
                resolve();
            });

            this.client.on('data', (data) => {
                this.handleData(data.toString());
            });

            this.client.on('error', (error) => {
                this.emit('error', error);
                reject(error);
            });

            this.client.on('close', () => {
                this.connected = false;
                this.emit('disconnected');
            });

            // Set timeout for connection
            setTimeout(() => {
                if (!this.connected) {
                    reject(new Error('Connection timeout'));
                }
            }, 5000);
        });
    }

    public disconnect(): void {
        if (this.client) {
            this.client.destroy();
            this.client = null;
            this.connected = false;
        }
    }

    public isConnected(): boolean {
        return this.connected;
    }

    private handleData(data: string): void {
        this.buffer += data;
        
        // Process complete messages (newline-delimited JSON)
        let lines = this.buffer.split('\n');
        this.buffer = lines.pop() || '';
        
        for (const line of lines) {
            if (line.trim()) {
                try {
                    const response: FujisanResponse = JSON.parse(line);
                    this.handleResponse(response);
                } catch (error) {
                    console.error('Failed to parse response:', line, error);
                }
            }
        }
    }

    private handleResponse(response: FujisanResponse): void {
        if (response.type === 'event') {
            this.emit('event', response);
            if (response.event) {
                this.emit(response.event, response.data);
                // Log important events for debugging
                if (response.event === 'breakpoint_hit') {
                    console.log('Fujisan breakpoint hit event:', response.data);
                }
            }
        } else if (response.type === 'response' && response.id) {
            const handler = this.pendingRequests.get(response.id);
            if (handler) {
                handler(response);
                this.pendingRequests.delete(response.id);
            }
        }
    }

    public async sendCommand(command: string, params?: any): Promise<any> {
        if (!this.connected) {
            throw new Error('Not connected to Fujisan. Please ensure Fujisan is running and TCP server is enabled.');
        }

        const id = `req-${++this.requestId}`;
        const request: FujisanCommand = {
            command,
            id,
            params
        };

        return new Promise((resolve, reject) => {
            this.pendingRequests.set(id, (response) => {
                if (response.status === 'error') {
                    // Provide more context for common errors
                    let errorMsg = response.error || 'Unknown error';
                    if (errorMsg.includes('not paused') && command.includes('resume')) {
                        // Emulation is already running, which is fine
                        resolve({ status: 'already_running' });
                        return;
                    }
                    reject(new Error(errorMsg));
                } else {
                    resolve(response.result);
                }
            });

            const message = JSON.stringify(request) + '\n';
            this.client!.write(message);

            // Timeout for response
            setTimeout(() => {
                if (this.pendingRequests.has(id)) {
                    this.pendingRequests.delete(id);
                    reject(new Error('Request timeout'));
                }
            }, 10000);
        });
    }

    // Media commands
    public async insertDisk(drive: number, path: string): Promise<any> {
        return this.sendCommand('media.insert_disk', { drive, path });
    }

    public async ejectDisk(drive: number): Promise<any> {
        return this.sendCommand('media.eject_disk', { drive });
    }

    public async loadXex(path: string): Promise<any> {
        return this.sendCommand('media.load_xex', { path });
    }

    public async loadXexForDebug(path: string): Promise<any> {
        return this.sendCommand('debug.load_xex_for_debug', { path });
    }

    public async insertCartridge(path: string): Promise<any> {
        return this.sendCommand('media.insert_cartridge', { path });
    }

    public async ejectCartridge(): Promise<any> {
        return this.sendCommand('media.eject_cartridge');
    }

    // System commands
    public async coldBoot(): Promise<any> {
        return this.sendCommand('system.cold_boot');
    }

    public async warmBoot(): Promise<any> {
        return this.sendCommand('system.warm_boot');
    }

    // System pause/resume (different from debug pause/resume)
    public async systemPause(): Promise<any> {
        return this.sendCommand('system.pause');
    }

    public async systemResume(): Promise<any> {
        return this.sendCommand('system.resume');
    }

    public async setSpeed(percentage: number): Promise<any> {
        return this.sendCommand('system.set_speed', { percentage });
    }

    // Debug commands
    public async pause(): Promise<any> {
        return this.sendCommand('debug.pause');
    }

    public async resume(): Promise<any> {
        return this.sendCommand('debug.resume');
    }

    public async getRegisters(): Promise<any> {
        return this.sendCommand('debug.get_registers');
    }

    public async readMemory(address: number, length: number): Promise<any> {
        return this.sendCommand('debug.read_memory', { address, length });
    }

    public async writeMemory(address: number, value: number): Promise<any> {
        return this.sendCommand('debug.write_memory', { address, value });
    }

    public async addBreakpoint(address: number): Promise<any> {
        return this.sendCommand('debug.add_breakpoint', { address });
    }

    public async removeBreakpoint(address: number): Promise<any> {
        return this.sendCommand('debug.remove_breakpoint', { address });
    }

    public async clearBreakpoints(): Promise<any> {
        return this.sendCommand('debug.clear_breakpoints');
    }

    public async step(): Promise<any> {
        return this.sendCommand('debug.step');
    }

    public async stepInstruction(): Promise<any> {
        return this.sendCommand('debug.step_instruction');
    }

    public async stepInto(): Promise<any> {
        return this.sendCommand('debug.step_into');
    }

    public async stepOver(): Promise<any> {
        return this.sendCommand('debug.step_over');
    }

    public async disassemble(address: number, lines: number): Promise<any> {
        return this.sendCommand('debug.disassemble', { address, lines });
    }

    // Input commands
    public async sendText(text: string): Promise<any> {
        return this.sendCommand('input.send_text', { text });
    }

    public async sendKey(key: string, modifiers?: string[]): Promise<any> {
        return this.sendCommand('input.send_key', { key, modifiers });
    }

    public async consoleKey(key: string): Promise<any> {
        return this.sendCommand('input.console_key', { key });
    }

    // Status commands
    public async getState(): Promise<any> {
        return this.sendCommand('status.get_state');
    }
}