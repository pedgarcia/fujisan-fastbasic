import { EventEmitter } from 'events';
import { FujisanClient } from './fujisanClient';
import { SymbolTable, FastBasicVariableInfo } from './symbolTable';
import * as path from 'path';

export interface RuntimeBreakpoint {
    id: number;
    line: number;
    address?: number;
    verified: boolean;
}

export interface RuntimeStackFrame {
    index: number;
    name: string;
    file: string;
    line: number;
    column?: number;
    address?: number;
}

export interface RuntimeVariable {
    name: string;
    value: string | number | RuntimeVariable[];
    type: string;
    address?: number;
    reference?: number;
}

export class FastBasicRuntime extends EventEmitter {
    private sourceFile: string = '';
    private fujisan: FujisanClient;
    private symbolTable: SymbolTable;
    private breakpoints: Map<number, RuntimeBreakpoint> = new Map();
    private nextBreakpointId = 1;
    private currentLine = 0;
    private currentAddress = 0;
    private isPaused = false;
    private callStack: RuntimeStackFrame[] = [];
    private userBreakpointAddresses: Set<number> = new Set();
    private interpreterBreakpointAddress?: number;
    private interpreterBreakpointSet: boolean = false;
    private steppingTemporarilyDisabledInterpreterBP: boolean = false;

    constructor(private outputChannel?: any) {
        super();
        this.fujisan = new FujisanClient();
        this.symbolTable = new SymbolTable();
        
        // Set up Fujisan event handlers
        this.fujisan.on('breakpoint_hit', (data) => {
            this.handleBreakpointHit(data);
        });
        this.fujisan.on('emulation_paused', (data) => {
            this.handleEmulationPaused(data);
        });
        
        this.fujisan.on('error', (error) => {
            this.emit('error', error);
        });
    }

    public async start(program: string, lblPath?: string, stopOnEntry: boolean = false): Promise<void> {
        this.sourceFile = program;
        
        // Load symbol table if available
        if (lblPath) {
            this.log(`Loading debug symbols from: ${lblPath}`);
            const loaded = await this.symbolTable.loadFromLblFile(lblPath);
            if (!loaded) {
                this.log(`ERROR: Failed to load debug symbols from ${lblPath}`);
            } else {
                const mappings = this.symbolTable.getAllLineMappings();
                this.log(`Symbol table loaded with ${mappings.length} line mappings`);
                if (mappings.length > 0) {
                    this.log(`Sample mappings: ${mappings.slice(0, 5).map(m => `Line ${m.line}->0x${m.address.toString(16)}`).join(', ')}`);
                }
            }
        } else {
            this.log('WARNING: No debug symbols path provided - breakpoints will not work');
        }
        
        // Connect to Fujisan
        if (!this.fujisan.isConnected()) {
            await this.fujisan.connect();
        }
        
        // Cold boot to ensure clean state
        await this.fujisan.coldBoot();
        
        // Load the program for debugging - it will load and then pause
        const xexPath = program.replace(/\.(bas|fb)$/, '.xex');
        this.log(`Loading XEX for debugging: ${xexPath}`);
        const loadResult = await this.fujisan.loadXexForDebug(xexPath);
        this.log(`Program loaded and paused. Entry point: ${loadResult.entry_point || 'unknown'}`);
        
        // The program is loaded and paused, ready for breakpoints
        this.isPaused = true;

        // Prepare interpreter-dispatch breakpoint location from symbols
        await this.resolveInterpreterBreakpointAddress();
        
        if (stopOnEntry) {
            // Emit the event - we're stopped at the beginning
            this.emit('stopOnEntry');
        } else {
            // We'll start execution after user breakpoints are set
            this.log('Program loaded and paused. Ready for breakpoints.');
        }
    }

    public async stop(): Promise<void> {
        if (this.fujisan.isConnected()) {
            await this.fujisan.clearBreakpoints();
            this.fujisan.disconnect();
        }
        this.breakpoints.clear();
        this.emit('end');
    }

    public async continue(): Promise<void> {
        if (this.isPaused) {
            try {
                // Resume execution using debug.resume
                await this.fujisan.resume();
                this.isPaused = false;
                this.log('Resumed execution');
            } catch (error: any) {
                console.error('Failed to continue:', error);
                this.log(`Failed to continue: ${error.message}`);
                // Try to recover state
                this.isPaused = false;
            }
        }
    }

    public async pause(): Promise<void> {
        if (!this.isPaused) {
            await this.fujisan.pause();
            this.isPaused = true;
            await this.updateCurrentPosition();
            this.emit('stopOnPause');
        }
    }

    public async step(type: 'in' | 'over' | 'out' = 'over'): Promise<void> {
        if (!this.isPaused) {
            await this.pause();
        }
        
        this.log(`Stepping ${type}...`);
        
        // Temporarily remove interpreter breakpoint to avoid spurious hits during single stepping
        if (this.interpreterBreakpointSet && this.interpreterBreakpointAddress !== undefined) {
            try {
                await this.fujisan.removeBreakpoint(this.interpreterBreakpointAddress);
                this.steppingTemporarilyDisabledInterpreterBP = true;
                this.interpreterBreakpointSet = false;
            } catch (e: any) {
                this.log(`WARNING: Failed to temporarily remove interpreter breakpoint: ${e.message}`);
            }
        }

        // Use instruction-level stepping for precise debugging
        switch (type) {
            case 'in':
                await this.fujisan.stepInto();
                break;
            case 'over':
                await this.fujisan.stepOver();
                break;
            case 'out':
                // Step out is not directly supported, use step over repeatedly
                // until we return from the current function
                // For now, just do a step over
                await this.fujisan.stepOver();
                break;
            default:
                await this.fujisan.stepOver();
        }
        
        // Update position after step
        await this.updateCurrentPosition();
        
        // Restore interpreter breakpoint if we disabled it
        if (this.steppingTemporarilyDisabledInterpreterBP) {
            await this.ensureInterpreterBreakpoint();
            this.steppingTemporarilyDisabledInterpreterBP = false;
        }

        this.log(`After step: now at line ${this.currentLine}`);
        this.emit('stopOnStep');
    }

    public async setBreakpoint(filePath: string, line: number): Promise<RuntimeBreakpoint> {
        const bp: RuntimeBreakpoint = {
            id: this.nextBreakpointId++,
            line,
            verified: false
        };
        
        this.log(`Setting breakpoint at line ${line}`);
        
        // Try to find address for this line
        const address = this.symbolTable.getAddressForLine(line);
        if (address !== undefined) {
            bp.address = address;
            // We don't set a raw CPU breakpoint at the bytecode address because FastBasic bytecode is interpreted.
            // Instead we maintain the address and trap in the interpreter dispatch.
            this.userBreakpointAddresses.add(address);
            
            // Ensure interpreter breakpoint is armed so we can intercept execution at statement boundaries
            const armed = await this.ensureInterpreterBreakpoint();
            bp.verified = armed;
            this.log(`Breakpoint at line ${line} mapped to bytecode 0x${address.toString(16)} (armed via interpreter trap=${armed})`);
        } else {
            this.log(`WARNING: No address mapping found for line ${line}`);
            const mappings = this.symbolTable.getAllLineMappings();
            if (mappings.length === 0) {
                this.log(`ERROR: Symbol table is empty! Debug symbols may not have loaded correctly.`);
            } else {
                this.log(`Available lines: ${mappings.map(m => m.line).join(', ')}`);
            }
        }
        
        this.breakpoints.set(bp.id, bp);
        this.emit('breakpointValidated', bp);
        
        return bp;
    }

    private log(message: string): void {
        if (this.outputChannel) {
            this.outputChannel.appendLine(message);
        } else {
            console.log(message);
        }
    }

    public async clearBreakpoint(filePath: string, line: number): Promise<void> {
        // Find breakpoint by line
        for (const [id, bp] of this.breakpoints.entries()) {
            if (bp.line === line) {
                if (bp.address !== undefined) this.userBreakpointAddresses.delete(bp.address);
                this.breakpoints.delete(id);
                break;
            }
        }
    }

    public async clearAllBreakpoints(): Promise<void> {
        await this.fujisan.clearBreakpoints();
        this.breakpoints.clear();
        this.userBreakpointAddresses.clear();
        this.interpreterBreakpointSet = false;
    }

    public getBreakpoints(): RuntimeBreakpoint[] {
        return Array.from(this.breakpoints.values());
    }

    public async stack(): Promise<RuntimeStackFrame[]> {
        // Update current position from PC
        await this.updateCurrentPosition();
        
        this.log(`Stack trace: line ${this.currentLine} (PC: 0x${this.currentAddress.toString(16)})`);
        
        // Return current position as single frame
        // TODO: Implement proper call stack tracking for PROC calls
        return [{
            index: 0,
            name: 'main',
            file: this.sourceFile,
            line: this.currentLine || 1,
            column: 0,
            address: this.currentAddress
        }];
    }

    public async getVariables(): Promise<RuntimeVariable[]> {
        const variables: RuntimeVariable[] = [];
        const allVars = this.symbolTable.getAllVariables();
        
        for (const varSymbol of allVars) {
            const type = FastBasicVariableInfo.getVariableType(varSymbol.name);
            const size = FastBasicVariableInfo.getVariableSize(varSymbol.name);
            
            if (size > 0) {
                // Read variable value from memory
                const memData = await this.fujisan.readMemory(varSymbol.address, size);
                
                let value: any;
                if (type === 'BYTE') {
                    value = memData.data[0];
                } else if (type === 'WORD') {
                    value = memData.data[0] + (memData.data[1] << 8);
                } else if (type === 'STRING') {
                    // Read string until null terminator
                    let str = '';
                    for (const byte of memData.data) {
                        if (byte === 0) break;
                        str += String.fromCharCode(byte);
                    }
                    value = str;
                } else {
                    value = memData.data;
                }
                
                variables.push({
                    name: varSymbol.name,
                    value: FastBasicVariableInfo.formatValue(value, type),
                    type,
                    address: varSymbol.address
                });
            }
        }
        
        return variables;
    }

    public async evaluate(expression: string): Promise<string> {
        // Simple evaluation - check if it's a variable
        const variable = this.symbolTable.getVariable(expression.toUpperCase());
        if (variable) {
            const type = FastBasicVariableInfo.getVariableType(variable.name);
            const size = FastBasicVariableInfo.getVariableSize(variable.name);
            
            if (size > 0) {
                const memData = await this.fujisan.readMemory(variable.address, size);
                let value: any;
                
                if (type === 'BYTE') {
                    value = memData.data[0];
                } else if (type === 'WORD') {
                    value = memData.data[0] + (memData.data[1] << 8);
                } else {
                    value = memData.data;
                }
                
                return FastBasicVariableInfo.formatValue(value, type);
            }
        }
        
        // Check if it's a memory address (e.g., PEEK(1536))
        const peekMatch = expression.match(/^PEEK\((\d+)\)$/i);
        if (peekMatch) {
            const address = parseInt(peekMatch[1]);
            const memData = await this.fujisan.readMemory(address, 1);
            return memData.data[0].toString();
        }
        
        const dpeekMatch = expression.match(/^DPEEK\((\d+)\)$/i);
        if (dpeekMatch) {
            const address = parseInt(dpeekMatch[1]);
            const memData = await this.fujisan.readMemory(address, 2);
            const value = memData.data[0] + (memData.data[1] << 8);
            return value.toString();
        }
        
        return 'undefined';
    }

    private parsePcValue(rawPc: unknown): number {
        if (typeof rawPc === 'number') {
            return rawPc >>> 0; // Ensure unsigned
        }
        if (typeof rawPc === 'string') {
            const s = rawPc.trim();
            // Common formats: "$2490", "0x2490", "2490" (hex) or "9352" (decimal)
            if (s.startsWith('$')) {
                return parseInt(s.slice(1), 16) >>> 0;
            }
            if (s.toLowerCase().startsWith('0x')) {
                return parseInt(s.slice(2), 16) >>> 0;
            }
            // If it contains hex letters, treat as hex
            if (/[a-fA-F]/.test(s)) {
                return parseInt(s, 16) >>> 0;
            }
            // All digits: prefer decimal (Fujisan may return decimal strings)
            if (/^\d+$/.test(s)) {
                return parseInt(s, 10) >>> 0;
            }
            // Fallback to hex
            return parseInt(s, 16) >>> 0;
        }
        // Unknown format
        return 0;
    }

    private async updateCurrentPosition(): Promise<void> {
        try {
            // Get current PC from registers
            const registers = await this.fujisan.getRegisters();
            this.log(`Raw registers: ${JSON.stringify(registers)}`);
            const pc = this.parsePcValue((registers && (registers.pc ?? registers.PC)) as unknown);
            
            this.currentAddress = pc;
            this.log(`Current PC: 0x${pc.toString(16)}`);
            
            // Prefer mapping via FastBasic interpreter bytecode pointer (interpreter_cptr)
            const cptr = await this.readInterpreterBytecodePointer();
            if (cptr !== undefined) {
                const exactLine = this.symbolTable.getLineForAddress(cptr);
                if (exactLine !== undefined) {
                    this.currentLine = exactLine;
                    this.log(`Mapped CPTR 0x${cptr.toString(16)} to line ${exactLine}`);
                    return;
                }
                const nearLine = this.symbolTable.getNearestLineForAddress(cptr);
                if (nearLine !== undefined) {
                    this.currentLine = nearLine;
                    this.log(`Mapped CPTR 0x${cptr.toString(16)} to nearest line ${nearLine}`);
                    return;
                }
                this.log(`INFO: CPTR 0x${cptr.toString(16)} did not map to a source line`);
            }

            // Fallback: Try to map PC to source line
            // 1) Exact match preferred, considering small backward offsets
            let mappedLine: number | undefined = undefined;
            const MAX_BACK_OFFSET = 4; // a few bytes to account for post-breakpoint PC increment
            for (let delta = 0; delta <= MAX_BACK_OFFSET; delta++) {
                const candidate = this.symbolTable.getLineForAddress(pc - delta);
                if (candidate !== undefined) {
                    mappedLine = candidate;
                    if (delta > 0) {
                        this.log(`Adjusted PC back by ${delta} to map to line ${candidate}`);
                    }
                    break;
                }
            }

            // 2) Fallback to nearest <= address when exact match not found
            if (mappedLine === undefined) {
                mappedLine = this.symbolTable.getNearestLineForAddress(pc);
            }

            if (mappedLine !== undefined) {
                this.currentLine = mappedLine;
                this.log(`Mapped PC 0x${pc.toString(16)} to line ${mappedLine}`);
            } else {
                this.log(`WARNING: Could not map PC 0x${pc.toString(16)} to any source line`);
                // Try to find the closest line
                const mappings = this.symbolTable.getAllLineMappings();
                if (mappings.length > 0) {
                    // Default to first line if we can't find a mapping
                    this.currentLine = mappings[0].line;
                    this.log(`Using fallback line ${this.currentLine}`);
                }
            }
        } catch (error: any) {
            this.log(`Failed to update position: ${error.message}`);
        }
    }

    private async handleBreakpointHit(data: any): Promise<void> {
        const addrStr = data && (data.address || data.pc || data.PC);
        const hitAddress = typeof addrStr === 'string' ? this.parsePcValue(addrStr) : (typeof addrStr === 'number' ? addrStr : undefined);
        this.log(`Breakpoint hit at address: ${hitAddress !== undefined ? '0x' + hitAddress.toString(16) : 'unknown'}`);

        // Determine if this is our interpreter-dispatch breakpoint
        const isInterpreterTrap = this.interpreterBreakpointAddress !== undefined && hitAddress === this.interpreterBreakpointAddress;

        if (isInterpreterTrap) {
            // Inspect current bytecode pointer and see if it matches a user breakpoint
            const cptr = await this.readInterpreterBytecodePointer();
            if (cptr !== undefined) {
                if (this.userBreakpointAddresses.has(cptr)) {
                    // Map and stop
                    const line = this.symbolTable.getLineForAddress(cptr) ?? this.symbolTable.getNearestLineForAddress(cptr) ?? 1;
                    this.currentLine = line;
                    this.currentAddress = cptr; // Track bytecode address for clarity
                    this.isPaused = true;
                    this.log(`User breakpoint MATCH: CPTR 0x${cptr.toString(16)} => line ${line}`);
                    this.emit('stopOnBreakpoint');
                    return;
                }
                // Not a user breakpoint: auto-continue
                this.log(`Interpreter trap at CPTR 0x${cptr.toString(16)} (no user BP) -> resume`);
                await this.fujisan.resume();
                this.isPaused = false;
                return;
            }
            // If we couldn't read CPTR, just update position normally and stop
        }

        // Default behavior: update and stop (could be a manual BP or different trap)
        this.isPaused = true;
        await this.updateCurrentPosition();
        this.emit('stopOnBreakpoint');
    }

    private async handleEmulationPaused(data: any): Promise<void> {
        // Generic pause handler: treat as a potential breakpoint hit
        const addrStr = data && (data.pc || data.address || data.PC);
        const hitAddress = typeof addrStr === 'string' ? this.parsePcValue(addrStr) : (typeof addrStr === 'number' ? addrStr : undefined);
        this.log(`Emulation paused at ${hitAddress !== undefined ? '0x' + hitAddress.toString(16) : 'unknown'}`);

        // Reuse breakpoint logic
        await this.handleBreakpointHit({ address: hitAddress });
    }

    private async resolveInterpreterBreakpointAddress(): Promise<void> {
        // Try preferred dispatch point right before executing a bytecode
        const candidates = ['interpreter_jump_ax', 'interpreter_run'];
        for (const name of candidates) {
            const sym = this.symbolTable.getSymbol(name);
            if (sym) {
                this.interpreterBreakpointAddress = sym.address;
                this.log(`Interpreter dispatch symbol '${name}' at 0x${sym.address.toString(16)}`);
                return;
            }
        }
        this.log('WARNING: Could not locate interpreter dispatch symbol; line breakpoints may not work');
    }

    private async ensureInterpreterBreakpoint(): Promise<boolean> {
        if (this.interpreterBreakpointSet) return true;
        if (this.interpreterBreakpointAddress === undefined) {
            await this.resolveInterpreterBreakpointAddress();
        }
        if (this.interpreterBreakpointAddress === undefined) return false;
        try {
            await this.fujisan.addBreakpoint(this.interpreterBreakpointAddress);
            this.interpreterBreakpointSet = true;
            this.log(`Interpreter breakpoint set at 0x${this.interpreterBreakpointAddress.toString(16)}`);
            return true;
        } catch (e: any) {
            this.log(`ERROR: Failed to set interpreter breakpoint: ${e.message}`);
            this.interpreterBreakpointSet = false;
            return false;
        }
    }

    private async readInterpreterBytecodePointer(): Promise<number | undefined> {
        // Locate interpreter bytecode pointer symbol in zero page
        const sym = this.symbolTable.getSymbol('interpreter_cptr') || this.symbolTable.getSymbol('cptr');
        if (!sym) return undefined;
        try {
            const mem = await this.fujisan.readMemory(sym.address, 2);
            const lo = mem.data[0] ?? 0;
            const hi = mem.data[1] ?? 0;
            const addr = (hi << 8) | lo;
            this.log(`Interpreter CPTR read: 0x${addr.toString(16)} (from ZP ${sym.address.toString(16)})`);
            return addr >>> 0;
        } catch (e: any) {
            this.log(`Failed to read interpreter CPTR: ${e.message}`);
            return undefined;
        }
    }

    public async getRegisters(): Promise<any> {
        return await this.fujisan.getRegisters();
    }

    public async readMemory(address: number, length: number): Promise<any> {
        return await this.fujisan.readMemory(address, length);
    }

    public async writeMemory(address: number, value: number): Promise<void> {
        await this.fujisan.writeMemory(address, value);
    }

    public async disassemble(address: number, lines: number): Promise<any> {
        return await this.fujisan.disassemble(address, lines);
    }
}