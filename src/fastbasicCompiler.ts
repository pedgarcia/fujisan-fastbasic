import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';

export interface CompileResult {
    success: boolean;
    xexPath?: string;
    lblPath?: string;
    errors: CompileError[];
    warnings: CompileWarning[];
    output: string;
}

export interface CompileError {
    file: string;
    line: number;
    column: number;
    message: string;
}

export interface CompileWarning {
    file: string;
    line: number;
    message: string;
}

export class FastBasicCompiler {
    private compilerPath: string | undefined;
    private outputChannel: vscode.OutputChannel;

    constructor(outputChannel: vscode.OutputChannel) {
        this.outputChannel = outputChannel;
    }

    public async findCompiler(): Promise<string | undefined> {
        // Check configuration first
        const configPath = vscode.workspace.getConfiguration('fujisan-fastbasic').get<string>('compilerPath');
        if (configPath && fs.existsSync(configPath)) {
            this.compilerPath = configPath;
            return configPath;
        }

        // Try to find in common locations (including 'fb' binary name)
        const possiblePaths = [
            '/Users/pgarcia/dev/atari/fastbasic/build/bin/fb',  // Your specific location
            '/usr/local/bin/fb',
            '/usr/local/bin/fastbasic',
            '/opt/homebrew/bin/fb',
            '/opt/homebrew/bin/fastbasic',
            path.join(process.env.HOME || '', 'fastbasic/build/bin/fb'),
            path.join(process.env.HOME || '', 'fastbasic/fastbasic'),
            path.join(process.env.HOME || '', '.local/bin/fastbasic'),
            path.join(process.env.HOME || '', '.local/bin/fb')
        ];

        for (const testPath of possiblePaths) {
            if (fs.existsSync(testPath)) {
                this.compilerPath = testPath;
                return testPath;
            }
        }

        // Check if user has a binary elsewhere
        const userPath = await vscode.window.showInputBox({
            prompt: 'FastBasic compiler not found. Please enter the full path to the FastBasic compiler:',
            placeHolder: '/path/to/fastbasic'
        });

        if (userPath && fs.existsSync(userPath)) {
            this.compilerPath = userPath;
            // Save to configuration
            await vscode.workspace.getConfiguration('fujisan-fastbasic').update('compilerPath', userPath, true);
            return userPath;
        }

        return undefined;
    }

    public async compile(sourcePath: string, options?: { debug?: boolean }): Promise<CompileResult> {
        if (!this.compilerPath) {
            this.compilerPath = await this.findCompiler();
            if (!this.compilerPath) {
                return {
                    success: false,
                    errors: [{
                        file: sourcePath,
                        line: 0,
                        column: 0,
                        message: 'FastBasic compiler not found. Please install FastBasic or configure the compiler path.'
                    }],
                    warnings: [],
                    output: ''
                };
            }
        }

        const sourceDir = path.dirname(sourcePath);
        const sourceBase = path.basename(sourcePath, path.extname(sourcePath));
        const xexPath = path.join(sourceDir, sourceBase + '.xex');
        const lblPath = path.join(sourceDir, sourceBase + '.lbl');

        // Get additional flags from configuration
        const configFlags = vscode.workspace.getConfiguration('fujisan-fastbasic').get<string[]>('compilerFlags') || [];
        
        // Build compiler arguments
        const args: string[] = [];
        
        // Add debug flag if requested
        if (options?.debug) {
            args.push('-g');
            this.outputChannel.appendLine('Debug mode enabled - adding -g flag');
        }
        
        // Add configured flags
        args.push(...configFlags);
        
        // Add source file
        args.push(sourcePath);

        return new Promise((resolve) => {
            const errors: CompileError[] = [];
            const warnings: CompileWarning[] = [];
            let output = '';

            this.outputChannel.appendLine(`Compiling ${sourcePath}...`);
            this.outputChannel.appendLine(`Command: ${this.compilerPath} ${args.join(' ')}`);

            const process = spawn(this.compilerPath!, args, {
                cwd: sourceDir
            });

            process.stdout.on('data', (data) => {
                const text = data.toString();
                output += text;
                this.outputChannel.append(text);
            });

            process.stderr.on('data', (data) => {
                const text = data.toString();
                output += text;
                this.outputChannel.append(text);
                
                // Parse error messages
                const lines = text.split('\n');
                for (const line of lines) {
                    const errorMatch = line.match(/^(.+):(\d+):(\d+):\s*error:\s*(.+)$/);
                    if (errorMatch) {
                        errors.push({
                            file: errorMatch[1],
                            line: parseInt(errorMatch[2]),
                            column: parseInt(errorMatch[3]),
                            message: errorMatch[4]
                        });
                    }
                    
                    const warningMatch = line.match(/^(.+):(\d+):\s*warning:\s*(.+)$/);
                    if (warningMatch) {
                        warnings.push({
                            file: warningMatch[1],
                            line: parseInt(warningMatch[2]),
                            message: warningMatch[3]
                        });
                    }
                }
            });

            process.on('close', (code) => {
                const success = code === 0 && fs.existsSync(xexPath);
                
                if (success) {
                    this.outputChannel.appendLine(`Compilation successful: ${xexPath}`);
                    if (options?.debug) {
                        if (fs.existsSync(lblPath)) {
                            this.outputChannel.appendLine(`Debug symbols generated: ${lblPath}`);
                            // Log file size to verify it has content
                            const stats = fs.statSync(lblPath);
                            this.outputChannel.appendLine(`Debug symbols file size: ${stats.size} bytes`);
                        } else {
                            this.outputChannel.appendLine(`WARNING: Debug symbols NOT generated at ${lblPath}`);
                            this.outputChannel.appendLine(`This may mean the compiler doesn't support -g flag or needs a different syntax`);
                        }
                    }
                } else {
                    this.outputChannel.appendLine(`Compilation failed with code ${code}`);
                }

                const hasLblFile = success && options?.debug && fs.existsSync(lblPath);
                if (success && options?.debug && !hasLblFile) {
                    this.outputChannel.appendLine(`WARNING: Compilation succeeded but no .lbl file found`);
                    this.outputChannel.appendLine(`Expected at: ${lblPath}`);
                }
                
                resolve({
                    success,
                    xexPath: success ? xexPath : undefined,
                    lblPath: hasLblFile ? lblPath : undefined,
                    errors,
                    warnings,
                    output
                });
            });

            process.on('error', (error) => {
                this.outputChannel.appendLine(`Failed to start compiler: ${error.message}`);
                resolve({
                    success: false,
                    errors: [{
                        file: sourcePath,
                        line: 0,
                        column: 0,
                        message: `Failed to start compiler: ${error.message}`
                    }],
                    warnings: [],
                    output: error.message
                });
            });
        });
    }

    public async compileToMemory(sourcePath: string): Promise<{ success: boolean; data?: Buffer; errors: CompileError[] }> {
        const result = await this.compile(sourcePath);
        
        if (result.success && result.xexPath) {
            try {
                const data = fs.readFileSync(result.xexPath);
                // Optionally delete the temporary file
                // fs.unlinkSync(result.xexPath);
                return {
                    success: true,
                    data,
                    errors: []
                };
            } catch (error: any) {
                return {
                    success: false,
                    errors: [{
                        file: sourcePath,
                        line: 0,
                        column: 0,
                        message: `Failed to read compiled file: ${error.message}`
                    }]
                };
            }
        }
        
        return {
            success: false,
            errors: result.errors
        };
    }
}