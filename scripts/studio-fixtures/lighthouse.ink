// G0 test fixture: a deliberately plain five-knot game for exercising the
// compiler, the walker and the gates. Hand-written for the build, not a
// studio output, and never an exemplar for any seat (spec Part G, rule 1).
VAR has_key = false
VAR lamp_lit = false
-> shore

=== shore ===
The path from the shore runs up to the lighthouse door.
+ [Search the boathouse] -> boathouse
+ [Climb to the door] -> door

=== boathouse ===
Nets, a broken oar, and a brass key on a nail.
* [Take the key]
    ~ has_key = true
    You pocket the key.
    -> shore
+ [Leave it] -> shore

=== door ===
The door is locked.
+ {has_key} [Unlock it] -> lamp_room
+ [Knock] No one answers. -> shore
+ [Give up and go home] -> home

=== lamp_room ===
The great lamp is cold.
* [Light it]
    ~ lamp_lit = true
    The beam swings out over the water. #ending:lit
    -> END
* [Leave it dark] -> home

=== home ===
{lamp_lit: Behind you the beam turns.|Behind you the tower stays dark.} #ending:home
-> END
