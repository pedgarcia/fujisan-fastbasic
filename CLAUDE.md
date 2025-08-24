# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a VSCode extension that provides FastBasic development support with Fujisan emulator integration. Unlike the original vscode-fastbasic-debugger which uses file-based communication through the H4: device, this extension uses Fujisan's TCP server API for direct control and debugging.

## Key Architecture Decisions

### TCP-Based Communication
- Uses Fujisan's TCP server on localhost:6502
- JSON message protocol for all commands
- Real-time bidirectional communication
- Event-driven architecture for state changes

### Debug Symbol Mapping
- FastBasic compiler's `-g` flag generates `.lbl` files
- `.lbl` files contain line-to-address mappings (e.g., `al 001234 .LINE_42`)
- Symbol table parser maps source lines to memory addresses
- Enables accurate breakpoint placement without code modification

### Native Fujisan Integration
- No code injection or modification of user programs
- Uses Fujisan's built-in debugging capabilities
- Direct memory read/write access
- CPU register inspection and control

## Common Development Commands

### Build and Test
```bash
# Install dependencies
npm install

# Compile TypeScript
npm run compile

# Watch mode for development
npm run watch

# Run tests
npm test

# Package extension
npm run package

# Lint code
npm run lint
```

### Debug the Extension
1. Open project in VSCode
2. Press F5 to launch Extension Development Host
3. Open a FastBasic file in the new window
4. Set breakpoints and test debugging

## File Structure

```
src/
├── extension.ts           # Main extension entry point
├── debugAdapter.ts        # Debug Adapter Protocol implementation
├── fastbasicRuntime.ts    # Runtime engine for debugging
├── fujisanClient.ts       # TCP client for Fujisan communication
├── fastbasicCompiler.ts   # FastBasic compiler integration
├── symbolTable.ts         # .lbl file parser and symbol mapping
syntaxes/
└── fastbasic.tmLanguage.json  # Syntax highlighting definition
```

## Key Components

### FujisanClient
- Manages TCP connection to Fujisan
- Sends commands and receives responses/events
- Handles connection lifecycle and error recovery
- Implements all Fujisan API commands

### FastBasicCompiler
- Locates or downloads FastBasic compiler
- Executes compilation with appropriate flags
- Parses compiler output for errors
- Generates debug symbols with `-g` flag

### FastBasicRuntime
- Core debugging engine
- Manages breakpoints and execution state
- Translates between source lines and memory addresses
- Handles variable inspection and memory access

### DebugAdapter
- Implements VSCode's Debug Adapter Protocol
- Maps VSCode debug commands to runtime operations
- Manages debug session lifecycle
- Handles communication with VSCode debug UI

### SymbolTable
- Parses `.lbl` files from compiler
- Maps line numbers to memory addresses
- Identifies variables and procedures
- Enables accurate debugging without code modification

## Important Implementation Details

### Breakpoint Management
- Source line → Symbol table lookup → Memory address
- Breakpoints set directly in Fujisan via TCP
- No modification of user code required
- Verified breakpoints show as solid red dots

### Variable Inspection
- Variables identified from symbol table
- Memory read via Fujisan TCP API
- Type detection based on naming conventions:
  - `$` suffix: String variables
  - `%` suffix: Word (16-bit) variables
  - `()` suffix: Array variables
  - No suffix: Byte variables

### Step Debugging
- Uses Fujisan's native step capability
- Maintains current position via PC register
- Maps addresses back to source lines
- Supports step over/into/out operations

## Testing Approach

### Manual Testing
1. Create test FastBasic programs with various features
2. Test compilation with different options
3. Verify breakpoint functionality
4. Test variable inspection
5. Verify step debugging

### Automated Testing
- Unit tests for symbol table parser
- Integration tests for compiler
- Mock Fujisan TCP server for testing

## Current Status (August 2024)

### Working Features
- ✅ FastBasic syntax highlighting
- ✅ Compilation with FastBasic compiler
- ✅ XEX deployment to Fujisan via TCP
- ✅ Cold boot and no-reset deployment modes
- ✅ Symbol table parsing from .lbl files
- ✅ TCP communication protocol implementation
- ✅ Basic Debug Adapter Protocol structure

### Known Issues
- ❌ Breakpoints set but don't trigger correctly
- ❌ Position tracking shows wrong line when stopped
- ❌ Step debugging not working reliably
- ❌ Variable inspection UI not implemented
- ❌ Memory/register views not implemented

### Technical Challenges
- The program completes execution before breakpoints can trigger
- PC (Program Counter) mapping to source lines needs adjustment
- Need to investigate timing between `debug.load_xex_for_debug` and breakpoint setting

## Common Issues and Solutions

### Fujisan Not Connected
- Ensure Fujisan is running
- Enable TCP server from Tools menu
- Check firewall settings

### Compiler Not Found
- Configure compiler path in settings
- Download FastBasic for your platform (binary is named 'fb')
- Default location: `/Users/pgarcia/dev/atari/fastbasic/build/bin/fb`

### Breakpoints Not Working (Current Known Issue)
- This is a known issue under investigation
- The program runs to completion before breakpoints trigger
- Symbol table mapping is correct but execution timing is problematic

## Future Enhancements

- [ ] Auto-download FastBasic compiler
- [ ] Procedure call stack tracking
- [ ] Watch expressions
- [ ] Conditional breakpoints
- [ ] Multi-file debugging support
- [ ] Integration with FastBasic package manager
- [ ] Remote debugging support
- [ ] Performance profiling