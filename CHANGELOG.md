# Change Log

All notable changes to the "Fujisan FastBasic" extension will be documented in this file.

## [1.0.0] - 2024-08-24

### Initial Release

#### Features
- FastBasic syntax highlighting with comprehensive language support
- Build and deploy FastBasic programs to Fujisan emulator
- Two deployment modes:
  - Build and Run with cold boot (clean state)
  - Build and Run without reset (preserve memory)
- TCP-based communication with Fujisan emulator on port 6502
- Symbol table parsing from .lbl debug files
- Debug Adapter Protocol implementation (partial)
- Configuration options for compiler and emulator paths
- Cross-platform support (macOS, Windows, Linux)

#### Known Issues
- Debugging features (breakpoints, stepping) not fully functional
- Position tracking during debugging needs improvement
- Variable inspection UI not implemented
- Memory and register views not implemented

#### Technical Details
- Uses Fujisan's `debug.load_xex_for_debug` command for debug sessions
- Implements instruction-level stepping with `debug.step_into` and `debug.step_over`
- Symbol table correctly maps source lines to memory addresses
- Compiler integration with FastBasic's `-g` flag for debug symbols

#### Credits
- Developed by Paulo Garcia - 8bitrelics.com
- Based on concepts from vscode-fastbasic-debugger by Eric Carr
- Integrates with Fujisan emulator by Paulo Garcia
- Uses FastBasic compiler by dmsc