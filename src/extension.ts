import * as vscode from 'vscode';
import * as path from 'path';
import { FastBasicDebugSession } from './debugAdapter';
import { FastBasicCompiler } from './fastbasicCompiler';
import { FujisanClient } from './fujisanClient';
import { spawn } from 'child_process';

let outputChannel: vscode.OutputChannel;
let fujisanClient: FujisanClient | null = null;

export function activate(context: vscode.ExtensionContext) {
    // Create output channel
    outputChannel = vscode.window.createOutputChannel('Fujisan FastBasic');
    
    // Register commands
    context.subscriptions.push(
        vscode.commands.registerCommand('fujisan-fastbasic.buildAndRun', buildAndRun),
        vscode.commands.registerCommand('fujisan-fastbasic.buildAndRunNoReset', buildAndRunNoReset),
        vscode.commands.registerCommand('fujisan-fastbasic.build', build),
        vscode.commands.registerCommand('fujisan-fastbasic.startFujisan', startFujisan),
        vscode.commands.registerCommand('fujisan-fastbasic.debugFile', debugFile),
        vscode.commands.registerCommand('fujisan-fastbasic.runFile', runFile)
    );

    // Register debug adapter
    const factory = new FastBasicDebugAdapterDescriptorFactory(outputChannel);
    context.subscriptions.push(
        vscode.debug.registerDebugAdapterDescriptorFactory('fastbasic', factory)
    );

    // Register configuration provider
    const provider = new FastBasicConfigurationProvider();
    context.subscriptions.push(
        vscode.debug.registerDebugConfigurationProvider('fastbasic', provider)
    );

    // Initialize Fujisan client
    initializeFujisanClient();
}

export function deactivate() {
    if (fujisanClient) {
        fujisanClient.disconnect();
    }
}

async function initializeFujisanClient() {
    const config = vscode.workspace.getConfiguration('fujisan-fastbasic');
    const host = config.get<string>('fujisanHost') || 'localhost';
    const port = config.get<number>('fujisanPort') || 6502;
    
    fujisanClient = new FujisanClient(host, port);
}

async function ensureFujisanConnected(): Promise<boolean> {
    if (!fujisanClient) {
        initializeFujisanClient();
    }
    
    if (!fujisanClient!.isConnected()) {
        try {
            outputChannel.appendLine('Connecting to Fujisan TCP server...');
            await fujisanClient!.connect();
            outputChannel.appendLine('Connected to Fujisan');
            return true;
        } catch (error: any) {
            outputChannel.appendLine(`Failed to connect to Fujisan: ${error.message}`);
            
            // Ask user if they want to start Fujisan
            const answer = await vscode.window.showErrorMessage(
                'Fujisan TCP server is not running. Would you like to start Fujisan?',
                'Start Fujisan',
                'Cancel'
            );
            
            if (answer === 'Start Fujisan') {
                await startFujisan();
                // Try connecting again
                try {
                    await fujisanClient!.connect();
                    return true;
                } catch {
                    return false;
                }
            }
            return false;
        }
    }
    
    return true;
}

async function buildAndRun() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active FastBasic file');
        return;
    }
    
    const document = editor.document;
    if (document.languageId !== 'fastbasic' && !document.fileName.match(/\.(bas|fb)$/i)) {
        vscode.window.showErrorMessage('Active file is not a FastBasic file');
        return;
    }
    
    // Save the file first
    await document.save();
    
    outputChannel.show();
    outputChannel.clear();
    
    // Compile the program
    const compiler = new FastBasicCompiler(outputChannel);
    const result = await compiler.compile(document.fileName);
    
    if (!result.success) {
        vscode.window.showErrorMessage('Compilation failed. Check output for details.');
        return;
    }
    
    // Connect to Fujisan
    if (!await ensureFujisanConnected()) {
        return;
    }
    
    // Load and run the program
    try {
        // Cold boot to ensure clean state
        outputChannel.appendLine('Performing cold boot to clear memory...');
        await fujisanClient!.coldBoot();
        outputChannel.appendLine('Cold boot complete');
        
        // Small delay to let the system stabilize after cold boot
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // Load and run the XEX
        outputChannel.appendLine(`Loading XEX: ${result.xexPath}`);
        await fujisanClient!.loadXex(result.xexPath!);
        outputChannel.appendLine('Program loaded and running');
        vscode.window.showInformationMessage('Program is running in Fujisan');
    } catch (error: any) {
        outputChannel.appendLine(`Failed to load program: ${error.message}`);
        vscode.window.showErrorMessage(`Failed to load program: ${error.message}`);
    }
}

async function buildAndRunNoReset() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active FastBasic file');
        return;
    }
    
    const document = editor.document;
    if (document.languageId !== 'fastbasic' && !document.fileName.match(/\.(bas|fb)$/i)) {
        vscode.window.showErrorMessage('Active file is not a FastBasic file');
        return;
    }
    
    // Save the file first
    await document.save();
    
    outputChannel.show();
    outputChannel.clear();
    
    // Compile the program
    const compiler = new FastBasicCompiler(outputChannel);
    const result = await compiler.compile(document.fileName);
    
    if (!result.success) {
        vscode.window.showErrorMessage('Compilation failed. Check output for details.');
        return;
    }
    
    // Connect to Fujisan
    if (!await ensureFujisanConnected()) {
        return;
    }
    
    // Load and run the program WITHOUT cold boot
    try {
        outputChannel.appendLine('Loading program into Fujisan (no reset)...');
        outputChannel.appendLine(`Loading XEX: ${result.xexPath}`);
        await fujisanClient!.loadXex(result.xexPath!);
        outputChannel.appendLine('Program loaded and running');
        vscode.window.showInformationMessage('Program is running in Fujisan (no reset)');
    } catch (error: any) {
        outputChannel.appendLine(`Failed to load program: ${error.message}`);
        vscode.window.showErrorMessage(`Failed to load program: ${error.message}`);
    }
}

async function build() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active FastBasic file');
        return;
    }
    
    const document = editor.document;
    if (document.languageId !== 'fastbasic' && !document.fileName.match(/\.(bas|fb)$/i)) {
        vscode.window.showErrorMessage('Active file is not a FastBasic file');
        return;
    }
    
    // Save the file first
    await document.save();
    
    outputChannel.show();
    outputChannel.clear();
    
    // Compile the program
    const compiler = new FastBasicCompiler(outputChannel);
    const result = await compiler.compile(document.fileName);
    
    if (result.success) {
        vscode.window.showInformationMessage(`Build successful: ${result.xexPath}`);
    } else {
        vscode.window.showErrorMessage('Build failed. Check output for details.');
    }
}

async function startFujisan() {
    const config = vscode.workspace.getConfiguration('fujisan-fastbasic');
    const fujisanPath = config.get<string>('fujisanPath') || '/Applications/Fujisan.app';
    
    outputChannel.appendLine(`Starting Fujisan from ${fujisanPath}...`);
    
    try {
        if (process.platform === 'darwin') {
            // macOS - use open command
            spawn('open', [fujisanPath], { detached: true });
        } else if (process.platform === 'win32') {
            // Windows
            spawn(fujisanPath, [], { detached: true });
        } else {
            // Linux
            spawn(fujisanPath, [], { detached: true });
        }
        
        outputChannel.appendLine('Fujisan started');
        
        // Wait a moment for Fujisan to start
        await new Promise(resolve => setTimeout(resolve, 2000));
        
        // Try to enable TCP server
        // Note: This might need to be done manually by the user
        vscode.window.showInformationMessage(
            'Fujisan started. Please enable the TCP server from the Tools menu in Fujisan.'
        );
    } catch (error: any) {
        outputChannel.appendLine(`Failed to start Fujisan: ${error.message}`);
        vscode.window.showErrorMessage(`Failed to start Fujisan: ${error.message}`);
    }
}

async function debugFile() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active FastBasic file');
        return;
    }
    
    const document = editor.document;
    if (document.languageId !== 'fastbasic' && !document.fileName.match(/\.(bas|fb)$/i)) {
        vscode.window.showErrorMessage('Active file is not a FastBasic file');
        return;
    }
    
    // Start debugging
    vscode.debug.startDebugging(undefined, {
        type: 'fastbasic',
        name: 'Debug FastBasic',
        request: 'launch',
        program: document.fileName
    });
}

async function runFile() {
    await buildAndRun();
}

class FastBasicDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
    constructor(private outputChannel: vscode.OutputChannel) {}
    
    createDebugAdapterDescriptor(
        session: vscode.DebugSession,
        executable: vscode.DebugAdapterExecutable | undefined
    ): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
        // Return inline debug adapter
        return new vscode.DebugAdapterInlineImplementation(
            new FastBasicDebugSession(this.outputChannel)
        );
    }
}

class FastBasicConfigurationProvider implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(
        folder: vscode.WorkspaceFolder | undefined,
        config: vscode.DebugConfiguration,
        token?: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.DebugConfiguration> {
        
        // If launch.json is missing or empty
        if (!config.type && !config.request && !config.name) {
            const editor = vscode.window.activeTextEditor;
            if (editor && (editor.document.languageId === 'fastbasic' || 
                          editor.document.fileName.match(/\.(bas|fb)$/i))) {
                config.type = 'fastbasic';
                config.name = 'Debug FastBasic';
                config.request = 'launch';
                config.program = '${file}';
                config.stopOnEntry = false;
            }
        }
        
        if (!config.program) {
            return vscode.window.showInformationMessage("Cannot find a program to debug").then(_ => {
                return undefined;
            });
        }
        
        return config;
    }
}