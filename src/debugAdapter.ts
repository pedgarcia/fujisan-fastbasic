import {
    LoggingDebugSession,
    InitializedEvent, TerminatedEvent, StoppedEvent, BreakpointEvent,
    Thread, StackFrame, Scope, Source, Handles, Breakpoint
} from '@vscode/debugadapter';
import { DebugProtocol } from '@vscode/debugprotocol';
import { FastBasicRuntime, RuntimeBreakpoint } from './fastbasicRuntime';
import { FastBasicCompiler } from './fastbasicCompiler';
import * as path from 'path';
import * as vscode from 'vscode';

interface LaunchRequestArguments extends DebugProtocol.LaunchRequestArguments {
    program: string;
    stopOnEntry?: boolean;
    trace?: boolean;
    compilerPath?: string;
    fujisanHost?: string;
    fujisanPort?: number;
    coldBoot?: boolean;
}

export class FastBasicDebugSession extends LoggingDebugSession {
    private static threadID = 1;
    private runtime: FastBasicRuntime;
    private compiler: FastBasicCompiler;
    private variableHandles = new Handles<'locals' | 'globals'>();
    private outputChannel: vscode.OutputChannel;

    public constructor(outputChannel: vscode.OutputChannel) {
        super("fujisan-fastbasic-debug.txt");
        
        this.outputChannel = outputChannel;
        this.runtime = new FastBasicRuntime(outputChannel);
        this.compiler = new FastBasicCompiler(outputChannel);

        // Configure debugger
        this.setDebuggerLinesStartAt1(true);
        this.setDebuggerColumnsStartAt1(false);

        // Set up runtime event handlers
        this.runtime.on('stopOnEntry', () => {
            this.sendEvent(new StoppedEvent('entry', FastBasicDebugSession.threadID));
        });
        
        this.runtime.on('stopOnStep', () => {
            this.sendEvent(new StoppedEvent('step', FastBasicDebugSession.threadID));
        });
        
        this.runtime.on('stopOnBreakpoint', () => {
            this.sendEvent(new StoppedEvent('breakpoint', FastBasicDebugSession.threadID));
        });
        
        this.runtime.on('stopOnPause', () => {
            this.sendEvent(new StoppedEvent('pause', FastBasicDebugSession.threadID));
        });
        
        this.runtime.on('breakpointValidated', (bp: RuntimeBreakpoint) => {
            this.sendEvent(new BreakpointEvent('changed', {
                verified: bp.verified,
                id: bp.id
            } as DebugProtocol.Breakpoint));
        });
        
        this.runtime.on('end', () => {
            this.sendEvent(new TerminatedEvent());
        });
        
        this.runtime.on('error', (error) => {
            this.outputChannel.appendLine(`Runtime error: ${error}`);
        });
    }

    protected initializeRequest(response: DebugProtocol.InitializeResponse, args: DebugProtocol.InitializeRequestArguments): void {
        response.body = response.body || {};
        
        // Capabilities of this debug adapter
        response.body.supportsConfigurationDoneRequest = true;
        response.body.supportsEvaluateForHovers = true;
        response.body.supportsStepBack = false;
        response.body.supportsSetVariable = true;
        response.body.supportsRestartRequest = true;
        response.body.supportsGotoTargetsRequest = false;
        response.body.supportsStepInTargetsRequest = false;
        response.body.supportsCompletionsRequest = false;
        response.body.supportsModulesRequest = false;
        response.body.supportsReadMemoryRequest = true;
        response.body.supportsWriteMemoryRequest = true;
        response.body.supportsDisassembleRequest = true;

        this.sendResponse(response);
        this.sendEvent(new InitializedEvent());
    }

    protected async launchRequest(response: DebugProtocol.LaunchResponse, args: LaunchRequestArguments): Promise<void> {
        // Enable logging if requested
        if (args.trace) {
            // Logger setup handled by parent class
        }

        this.outputChannel.appendLine('Starting debug session...');
        
        try {
            // Compile the program with debug symbols
            this.outputChannel.appendLine(`Compiling ${args.program}...`);
            const compileResult = await this.compiler.compile(args.program, { debug: true });
            
            if (!compileResult.success) {
                // Report compilation errors
                for (const error of compileResult.errors) {
                    this.outputChannel.appendLine(`Error at line ${error.line}: ${error.message}`);
                }
                this.sendErrorResponse(response, 1, 'Compilation failed');
                return;
            }
            
            this.outputChannel.appendLine('Compilation successful');
            
            // Start the runtime - it will load the XEX without running it
            await this.runtime.start(
                args.program,
                compileResult.lblPath,
                args.stopOnEntry || false
            );
            
            this.outputChannel.appendLine('Debug session started - program loaded but not running');
            this.outputChannel.appendLine('IMPORTANT: Make sure the Debugger window is open in Fujisan (View -> Debugger)');
            this.sendResponse(response);
        } catch (error: any) {
            this.outputChannel.appendLine(`Failed to start debug session: ${error.message}`);
            this.sendErrorResponse(response, 2, error.message);
        }
    }

    protected async setBreakPointsRequest(response: DebugProtocol.SetBreakpointsResponse, args: DebugProtocol.SetBreakpointsArguments): Promise<void> {
        const path = args.source.path as string;
        const clientLines = args.lines || [];
        
        // Clear all breakpoints for this source file
        await this.runtime.clearAllBreakpoints();
        
        // Set new breakpoints
        const actualBreakpoints: DebugProtocol.Breakpoint[] = [];
        
        for (const line of clientLines) {
            const bp = await this.runtime.setBreakpoint(path, this.convertClientLineToDebugger(line));
            actualBreakpoints.push({
                verified: bp.verified,
                line: this.convertDebuggerLineToClient(bp.line),
                id: bp.id
            });
        }
        
        response.body = {
            breakpoints: actualBreakpoints
        };
        this.sendResponse(response);
    }

    protected configurationDoneRequest(response: DebugProtocol.ConfigurationDoneResponse, args: DebugProtocol.ConfigurationDoneArguments): void {
        super.configurationDoneRequest(response, args);
        
        // Configuration is done, breakpoints have been set
        this.outputChannel.appendLine('Configuration done - breakpoints are set');
        
        // Start execution of the loaded program (unless stopOnEntry is true)
        this.runtime.continue().then(() => {
            this.outputChannel.appendLine('Program execution started');
        }).catch(err => {
            this.outputChannel.appendLine(`Error starting program: ${err.message}`);
        });
    }

    protected threadsRequest(response: DebugProtocol.ThreadsResponse): void {
        response.body = {
            threads: [
                new Thread(FastBasicDebugSession.threadID, "main")
            ]
        };
        this.sendResponse(response);
    }

    protected async stackTraceRequest(response: DebugProtocol.StackTraceResponse, args: DebugProtocol.StackTraceArguments): Promise<void> {
        const frames = await this.runtime.stack();
        
        response.body = {
            stackFrames: frames.map(f => {
                const source = new Source(path.basename(f.file), this.convertDebuggerPathToClient(f.file));
                return new StackFrame(
                    f.index,
                    f.name,
                    source,
                    this.convertDebuggerLineToClient(f.line)
                );
            }),
            totalFrames: frames.length
        };
        this.sendResponse(response);
    }

    protected scopesRequest(response: DebugProtocol.ScopesResponse, args: DebugProtocol.ScopesArguments): void {
        response.body = {
            scopes: [
                new Scope("Locals", this.variableHandles.create("locals"), false),
                new Scope("Globals", this.variableHandles.create("globals"), false)
            ]
        };
        this.sendResponse(response);
    }

    protected async variablesRequest(response: DebugProtocol.VariablesResponse, args: DebugProtocol.VariablesArguments): Promise<void> {
        const variables = await this.runtime.getVariables();
        
        response.body = {
            variables: variables.map(v => ({
                name: v.name,
                value: v.value.toString(),
                type: v.type,
                variablesReference: 0
            }))
        };
        this.sendResponse(response);
    }

    protected async evaluateRequest(response: DebugProtocol.EvaluateResponse, args: DebugProtocol.EvaluateArguments): Promise<void> {
        const result = await this.runtime.evaluate(args.expression);
        
        response.body = {
            result,
            variablesReference: 0
        };
        this.sendResponse(response);
    }

    protected async continueRequest(response: DebugProtocol.ContinueResponse, args: DebugProtocol.ContinueArguments): Promise<void> {
        await this.runtime.continue();
        this.sendResponse(response);
    }

    protected async nextRequest(response: DebugProtocol.NextResponse, args: DebugProtocol.NextArguments): Promise<void> {
        await this.runtime.step('over');
        this.sendResponse(response);
    }

    protected async stepInRequest(response: DebugProtocol.StepInResponse, args: DebugProtocol.StepInArguments): Promise<void> {
        await this.runtime.step('in');
        this.sendResponse(response);
    }

    protected async stepOutRequest(response: DebugProtocol.StepOutResponse, args: DebugProtocol.StepOutArguments): Promise<void> {
        await this.runtime.step('out');
        this.sendResponse(response);
    }

    protected async pauseRequest(response: DebugProtocol.PauseResponse, args: DebugProtocol.PauseArguments): Promise<void> {
        await this.runtime.pause();
        this.sendResponse(response);
    }

    protected async disconnectRequest(response: DebugProtocol.DisconnectResponse, args: DebugProtocol.DisconnectArguments): Promise<void> {
        await this.runtime.stop();
        this.sendResponse(response);
    }

    protected async restartRequest(response: DebugProtocol.RestartResponse, args: DebugProtocol.RestartArguments): Promise<void> {
        // Stop current session
        await this.runtime.stop();
        
        // Restart with same configuration
        // This would need to re-launch with same arguments
        this.sendResponse(response);
    }

    protected async readMemoryRequest(response: DebugProtocol.ReadMemoryResponse, args: DebugProtocol.ReadMemoryArguments): Promise<void> {
        const address = parseInt(args.memoryReference);
        const count = args.count || 256;
        
        const data = await this.runtime.readMemory(address, count);
        
        response.body = {
            address: `0x${address.toString(16)}`,
            data: Buffer.from(data.data).toString('base64')
        };
        this.sendResponse(response);
    }

    protected async writeMemoryRequest(response: DebugProtocol.WriteMemoryResponse, args: DebugProtocol.WriteMemoryArguments): Promise<void> {
        const address = parseInt(args.memoryReference);
        const data = Buffer.from(args.data, 'base64');
        
        // Write each byte
        for (let i = 0; i < data.length; i++) {
            await this.runtime.writeMemory(address + i, data[i]);
        }
        
        response.body = {
            bytesWritten: data.length
        };
        this.sendResponse(response);
    }

    protected async disassembleRequest(response: DebugProtocol.DisassembleResponse, args: DebugProtocol.DisassembleArguments): Promise<void> {
        const address = parseInt(args.memoryReference);
        const instructionCount = args.instructionCount || 20;
        
        const result = await this.runtime.disassemble(address, instructionCount);
        
        response.body = {
            instructions: result.disassembly.map((instr: any) => ({
                address: instr.address,
                instruction: instr.hex,
                symbol: instr.instruction
            }))
        };
        this.sendResponse(response);
    }
}