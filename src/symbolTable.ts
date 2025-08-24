import * as fs from 'fs';
import * as path from 'path';

export interface DebugSymbol {
    name: string;
    address: number;
    line?: number;
    type?: string;
}

export interface LineMapping {
    line: number;
    address: number;
}

export class SymbolTable {
    private symbols: Map<string, DebugSymbol> = new Map();
    private lineToAddress: Map<number, number> = new Map();
    private addressToLine: Map<number, number> = new Map();
    private variables: Map<string, DebugSymbol> = new Map();

    constructor() {}

    public async loadFromLblFile(lblPath: string): Promise<boolean> {
        try {
            const content = fs.readFileSync(lblPath, 'utf-8');
            const result = this.parseLblContent(content);
            return result;
        } catch (error) {
            return false;
        }
    }

    private parseLblContent(content: string): boolean {
        const lines = content.split('\n');
        
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(';')) {
                continue;
            }

            // Parse different label formats
            // Format: al 00XXXX .label_name
            // Format: al 00XXXX .@FastBasic_LINE_nnn (FastBasic specific)
            // Format: al 00XXXX .LINE_nnn (generic)
            const match = trimmed.match(/^al\s+([0-9A-Fa-f]+)\s+\.(.+)$/);
            if (match) {
                const address = parseInt(match[1], 16);
                const name = match[2];

                // Check if it's a line number mapping
                // FastBasic uses @FastBasic_LINE_ prefix
                const lineMatch = name.match(/^(?:@FastBasic_)?LINE_(\d+)$/);
                if (lineMatch) {
                    const lineNum = parseInt(lineMatch[1]);
                    this.lineToAddress.set(lineNum, address);
                    this.addressToLine.set(address, lineNum);
                } else {
                    // It's a regular symbol (variable, procedure, etc.)
                    const symbol: DebugSymbol = {
                        name,
                        address
                    };

                    this.symbols.set(name, symbol);

                    // Check if it's a variable
                    // FastBasic uses fb_var_ prefix for variables
                    if (this.isVariable(name) || name.startsWith('fb_var_')) {
                        // For fb_var_ prefix, extract the actual variable name
                        const varName = name.startsWith('fb_var_') ? name.substring(7) : name;
                        const varSymbol = { ...symbol, name: varName };
                        this.variables.set(varName, varSymbol);
                    }
                }
            }
        }

        return this.symbols.size > 0 || this.lineToAddress.size > 0;
    }

    private isVariable(name: string): boolean {
        // FastBasic variables are typically uppercase
        // Arrays end with (), strings end with $
        return /^[A-Z][A-Z0-9_]*(\(\)|\$)?$/.test(name);
    }

    public getAddressForLine(line: number): number | undefined {
        return this.lineToAddress.get(line);
    }

    public getLineForAddress(address: number): number | undefined {
        return this.addressToLine.get(address);
    }

    public getNearestLineForAddress(address: number): number | undefined {
        // Find the nearest line that is <= the given address
        // Use a deterministic scan by addresses for stability
        let nearestLine: number | undefined;
        let nearestAddress = -1;

        for (const [line, addr] of this.lineToAddress.entries()) {
            if (addr <= address && addr > nearestAddress) {
                nearestAddress = addr;
                nearestLine = line;
            }
        }

        return nearestLine;
    }

    public getSymbol(name: string): DebugSymbol | undefined {
        return this.symbols.get(name);
    }

    public getVariable(name: string): DebugSymbol | undefined {
        return this.variables.get(name);
    }

    public getAllVariables(): DebugSymbol[] {
        return Array.from(this.variables.values());
    }

    public getAllSymbols(): DebugSymbol[] {
        return Array.from(this.symbols.values());
    }

    public getAllLineMappings(): LineMapping[] {
        const mappings: LineMapping[] = [];
        for (const [line, address] of this.lineToAddress.entries()) {
            mappings.push({ line, address });
        }
        return mappings.sort((a, b) => a.line - b.line);
    }

    public clear(): void {
        this.symbols.clear();
        this.lineToAddress.clear();
        this.addressToLine.clear();
        this.variables.clear();
    }
}

export class FastBasicVariableInfo {
    private static readonly VAR_TYPES = {
        BYTE: { suffix: '', size: 1 },
        WORD: { suffix: '%', size: 2 },
        FLOAT: { suffix: '', size: 6 },  // When floating point is enabled
        STRING: { suffix: '$', size: 256 },
        BYTE_ARRAY: { suffix: '()', size: -1 },  // Variable size
        WORD_ARRAY: { suffix: '%()', size: -1 }
    };

    public static getVariableType(name: string): string {
        if (name.endsWith('$')) return 'STRING';
        if (name.endsWith('%()')) return 'WORD_ARRAY';
        if (name.endsWith('()')) return 'BYTE_ARRAY';
        if (name.endsWith('%')) return 'WORD';
        return 'BYTE';
    }

    public static getVariableSize(name: string): number {
        const type = this.getVariableType(name);
        const typeInfo = this.VAR_TYPES[type as keyof typeof FastBasicVariableInfo.VAR_TYPES];
        return typeInfo ? typeInfo.size : 1;
    }

    public static formatValue(value: number | number[], type: string): string {
        switch (type) {
            case 'BYTE':
                return value.toString();
            case 'WORD':
                return value.toString();
            case 'STRING':
                if (Array.isArray(value)) {
                    // Convert byte array to string
                    let str = '';
                    for (const byte of value) {
                        if (byte === 0) break;  // Null terminator
                        str += String.fromCharCode(byte);
                    }
                    return `"${str}"`;
                }
                return '""';
            case 'BYTE_ARRAY':
            case 'WORD_ARRAY':
                if (Array.isArray(value)) {
                    return '[' + value.join(', ') + ']';
                }
                return '[]';
            default:
                return value.toString();
        }
    }
}