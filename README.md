# Fujisan FastBasic VSCode Extension

A VSCode extension for FastBasic development with Fujisan emulator integration. Build, deploy, and debug FastBasic programs directly from VSCode using Fujisan's TCP server API.

## Current Status

⚠️ **Note**: This extension is in active development. While compilation and deployment work reliably, the debugging features (breakpoints, stepping) are not yet fully functional. See [Known Issues](#known-issues) for details.

## Features

- **Syntax Highlighting**: Full FastBasic language support
- **Build Integration**: Compile FastBasic programs with a single command
- **Direct Deployment**: Load compiled XEX files directly into Fujisan emulator
- **Multiple Deploy Modes**: With cold boot (clean state) or without reset (preserve memory)
- **TCP Communication**: Uses Fujisan's TCP server for real-time control
- **Cross-Platform**: Works on macOS, Windows, and Linux
- **Debugging Support** (in development): Breakpoints, stepping, variable inspection

## Requirements

- **Fujisan Emulator**: Must be installed (default: `/Applications/Fujisan.app` on macOS)
- **FastBasic Compiler**: Cross-compiler for your platform
- **VSCode**: Version 1.75.0 or higher

## Installation

1. Install the extension from the VSCode marketplace (when published)
2. Configure the FastBasic compiler path if not auto-detected
3. Start Fujisan and enable TCP server (Tools → TCP Server)

## Usage

### Quick Start

1. Open a `.bas` or `.fb` file
2. Press `F5` to debug or use the Run button in the editor
3. Set breakpoints by clicking in the gutter
4. Use debug controls to step through code

### Commands

- **Build and Run in Fujisan**: Compile, perform cold boot, and run the current file
- **Build and Run in Fujisan (No Reset)**: Compile and run without cold boot (preserves memory state)
- **Build FastBasic Program**: Compile only without running
- **Debug File** (`F5`): Start debugging session (currently limited functionality)
- **Start Fujisan Emulator**: Launch Fujisan if not running

### Configuration

Configure the extension in VSCode settings:

```json
{
  "fujisan-fastbasic.compilerPath": "/path/to/fastbasic",
  "fujisan-fastbasic.fujisanPath": "/Applications/Fujisan.app",
  "fujisan-fastbasic.fujisanHost": "localhost",
  "fujisan-fastbasic.fujisanPort": 6502,
  "fujisan-fastbasic.autoStartTcpServer": true,
  "fujisan-fastbasic.compilerFlags": ["-g"]
}
```

## Debugging

### Features

- **Breakpoints**: Set/remove breakpoints in source code
- **Step Debugging**: Step over, into, and out of procedures
- **Variable Inspection**: View and modify variables during execution
- **Memory View**: Read and write memory directly
- **Disassembly**: View 6502 assembly code
- **Register View**: Inspect CPU registers

### Debug Configuration

Create a `.vscode/launch.json` file:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "fastbasic",
      "request": "launch",
      "name": "Debug FastBasic in Fujisan",
      "program": "${file}",
      "stopOnEntry": false,
      "coldBoot": true
    }
  ]
}
```

## How It Works

1. **Compilation**: Uses FastBasic cross-compiler to generate XEX files
2. **Debug Symbols**: Compiler generates `.lbl` files with line-to-address mappings
3. **TCP Protocol**: Communicates with Fujisan via JSON messages on port 6502
4. **DAP Integration**: Implements Debug Adapter Protocol for VSCode integration

## Differences from vscode-fastbasic-debugger

This extension takes a different approach from the original debugger:

- **TCP-based**: Uses Fujisan's TCP server instead of file-based H4: communication
- **Native Debugging**: Leverages Fujisan's built-in debug capabilities
- **No Code Injection**: Doesn't modify source code with debug procedures
- **Real-time Control**: Direct memory access and CPU control
- **Better Performance**: More efficient communication protocol

## Development

### Building from Source

```bash
npm install
npm run compile
```

### Testing

```bash
npm test
```

### Packaging

```bash
npm run package
```

## Known Issues

### Debugging Limitations
- **Breakpoints**: Breakpoints can be set but may not trigger correctly during execution
- **Position Tracking**: The debugger may not show the correct line when stopped
- **Variable Inspection**: Not fully implemented in the UI
- **Memory/Register Views**: Not yet implemented

### Working Features
- ✅ Syntax highlighting for FastBasic
- ✅ Compilation with FastBasic compiler
- ✅ Loading and running XEX files in Fujisan
- ✅ Cold boot and no-reset deployment modes
- ✅ TCP communication with Fujisan
- ✅ Symbol table parsing from .lbl files

## License

MIT

## Credits

- Based on concepts from the original vscode-fastbasic-debugger by Eric Carr
- Uses Fujisan emulator's TCP server API
- FastBasic compiler by dmsc
- Developed by Paulo Garcia - 8bitrelics.com