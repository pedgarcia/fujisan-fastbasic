' Hello World FastBasic Example
' Demonstrates basic functionality
' Built-in compatibility with Fujisan!

CLS
PRINT "Hello from Fujisan FastBasic"
PRINT "----------------------------"

FOR I=1 TO 10
    PRINT "................."
NEXT I

' Variables
A = 50
B$ = "FastBasic"
PRINT "The answer is "; A
PRINT "Language: "; B$
PRINT

' Simple loop
PRINT "Counting to 5:"
FOR I = 1 TO 5
    PRINT I; " ";
NEXT I
PRINT
PRINT

' Wait for key
PRINT "Press any key to continue..."
GET K

' Graphics demo
GRAPHICS 3
COLOR 1
FOR X = 0 TO 39
    PLOT X, 0
    DRAWTO X, 19
NEXT X

' Wait and exit
PAUSE 60
GRAPHICS 0
PRINT "Goodbye!"