using Windows.Gaming.Input;

namespace STREAM;

/// <summary>A controller's buttons, sticks (-1..1, up and left negative) and triggers (0..1).</summary>
internal readonly record struct PadState(Pad Buttons, float LeftX, float LeftY, float RightX, float RightY, float LeftTrigger, float RightTrigger)
{
    /// <summary>A Nintendo 64 controller's yellow C buttons: up, down, left, right. Null for any other controller.</summary>
    public bool[]? C { get; init; }
}

/// <summary>Buttons of a game controller, in the layout printed on a Stadia or Xbox pad.</summary>
[Flags]
internal enum Pad
{
    None = 0, Up = 1, Down = 2, Left = 4, Right = 8,
    A = 16, B = 32, X = 64, Y = 128, L1 = 256, R1 = 512, Start = 1024, Select = 2048, L3 = 4096, R3 = 8192,
    Directions = Up | Down | Left | Right,
}

/// <summary>
/// Game controllers, wired or Bluetooth, through Windows.Gaming.Input. Xbox-style pads are read through Gamepad;
/// anything else through RawGameController: the Stadia and Nintendo 64 controllers by their own layouts (below), others
/// as buttons 0–3 A B X Y, 4–5 L1 R1, 9 Start, 10 Select, a D-pad switch and the left stick on axes 0 and 1. The one that starts a game is player 1 (<see cref="LeadWithPressed"/>).
/// </summary>
internal static class GamePads
{
    private sealed class Slot
    {
        public required RawGameController Raw;
        public Gamepad? Xbox;
        public bool[] Buttons = Array.Empty<bool>();
        public GameControllerSwitchPosition[] Switches = Array.Empty<GameControllerSwitchPosition>();
        public double[] Axes = Array.Empty<double>();
        /// <summary>Axes read 0 until the controller sends its first report; they count only once a stick has been seen centred.</summary>
        public bool AxesLive;
    }

    // Raw button numbers for each Pad button (see the summary). Edit here if a controller reports a different layout.
    private static readonly (int Index, Pad Button)[] RawButtons =
        { (0, Pad.A), (1, Pad.B), (2, Pad.X), (3, Pad.Y), (4, Pad.L1), (5, Pad.R1), (9, Pad.Start), (10, Pad.Select) };

    // The Stadia controller (18D1:9400), as recorded from one over Bluetooth: ⋯ 6, ≡ 7 and the stick clicks 9 and 10. The
    // Stadia button is 8, Assistant 11 and Capture 12 (not used); the triggers are read from their axes (also 13 and 14).
    private static readonly (int Index, Pad Button)[] StadiaButtons =
        { (0, Pad.A), (1, Pad.B), (2, Pad.X), (3, Pad.Y), (4, Pad.L1), (5, Pad.R1), (6, Pad.Select), (7, Pad.Start), (9, Pad.L3), (10, Pad.R3) };
    private static bool IsStadia(ushort vendor, ushort product) => vendor == 0x18D1 && product == 0x9400;

    // The USB Nintendo 64 controller (0E6D:111D), as recorded from one: A 2, B 1, Z 6, L 4, R 5, Start 12, and C up 9,
    // down 3, left 0, right 8. It has no Ⓧ, Ⓨ, Select or R2, so outside Nintendo 64 games its C buttons stand in: left
    // Ⓧ, up Ⓨ, down Select, right R2. Z is L2. The browser's copy of this is in games/shared/pads.js.
    private static readonly (int Index, Pad Button)[] N64Buttons =
        { (2, Pad.A), (1, Pad.B), (0, Pad.X), (9, Pad.Y), (4, Pad.L1), (5, Pad.R1), (12, Pad.Start), (3, Pad.Select) };
    private const int N64Z = 6;
    private static readonly int[] N64C = { 9, 3, 0, 8 };
    internal static (int Index, Pad Button)[] LayoutFor(ushort vendor, ushort product, int buttons) =>
        IsStadia(vendor, product) ? StadiaButtons : vendor == 0x0E6D && product == 0x111D && buttons >= 13 ? N64Buttons : RawButtons;
    private static bool IsN64(RawGameController c) => c.HardwareVendorId == 0x0E6D && c.HardwareProductId == 0x111D && c.ButtonCount >= 13;

    private static readonly List<Slot> slots = new();
    private static bool started;

    /// <summary>Starts watching for controllers. Windows lists the ones already connected only after something subscribes.</summary>
    public static void Start()
    {
        if (started) return;
        started = true;
        try
        {
            RawGameController.RawGameControllerAdded += (_, c) => Add(c);
            RawGameController.RawGameControllerRemoved += (_, c) => { lock (slots) slots.RemoveAll(s => s.Raw == c); };
            foreach (var c in RawGameController.RawGameControllers) Add(c);
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or TypeLoadException or PlatformNotSupportedException) { }
    }

    private static void Add(RawGameController c)
    {
        if (c.ButtonCount < 4) return; // headsets and other devices with a button or two
        lock (slots)
        {
            if (slots.Any(s => s.Raw == c)) return;
            slots.Add(new Slot
            {
                Raw = c, Xbox = Gamepad.FromGameController(c),
                Buttons = new bool[c.ButtonCount], Switches = new GameControllerSwitchPosition[c.SwitchCount], Axes = new double[c.AxisCount],
            });
        }
    }

    /// <summary>The controller pressed last is a Nintendo 64 one, so what the app says about buttons should use its names.</summary>
    public static bool N64InHand { get; private set; }

    /// <summary>Makes the controller being pressed player 1. The app does this until a game starts, so whoever starts it is its player 1.</summary>
    public static void LeadWithPressed()
    {
        for (int i = 0; i < Count; i++)
        {
            if (Read(i) == Pad.None) continue;
            if (i > 0) lock (slots) if (i < slots.Count) { var s = slots[i]; slots.RemoveAt(i); slots.Insert(0, s); }
            return;
        }
    }

    /// <summary>How many controllers are connected.</summary>
    public static int Count { get { Start(); lock (slots) return slots.Count; } }

    /// <summary>What player <paramref name="player"/>'s controller (0 = the first) is pressing now; None if there is no such controller.</summary>
    public static Pad Read(int player) => ReadState(player)?.Buttons ?? Pad.None;

    /// <summary>
    /// One controller's buttons plus its sticks (-1..1, up and left negative) and triggers (0..1), or null if there
    /// is no such controller. For the web pages, which get the controllers from the app (see WebGameHost).
    /// </summary>
    public static PadState? ReadState(int player)
    {
        Start();
        Slot? s;
        lock (slots) s = player < slots.Count ? slots[player] : null;
        if (s == null) return null;
        try
        {
            if (s.Xbox != null)
            {
                var r = s.Xbox.GetCurrentReading();
                if (r.Buttons != GamepadButtons.None) N64InHand = false;
                return new PadState(ReadXbox(r), (float)r.LeftThumbstickX, (float)-r.LeftThumbstickY, (float)r.RightThumbstickX, (float)-r.RightThumbstickY, (float)r.LeftTrigger, (float)r.RightTrigger);
            }
            var buttons = ReadRaw(s);
            if (buttons != Pad.None) N64InHand = IsN64(s.Raw);
            // HID order: X Y (left stick), Z Rz (right stick), then the accelerator and brake (right and left triggers).
            float Axis(int i) => s.AxesLive && i < s.Axes.Length ? (float)(s.Axes[i] * 2 - 1) : 0;
            float Trigger(int i) => s.AxesLive && i < s.Axes.Length ? (float)Math.Clamp(s.Axes[i], 0, 1) : 0;
            if (IsN64(s.Raw))
            {
                var c = N64C.Select(i => s.Buttons[i]).ToArray();
                return new PadState(buttons, Axis(0), Axis(1), 0, 0, s.Buttons[N64Z] ? 1 : 0, c[3] ? 1 : 0) { C = c };
            }
            return new PadState(buttons, Axis(0), Axis(1), Axis(2), Axis(3), Trigger(5), Trigger(4));
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or ObjectDisposedException) { return null; }
    }

    private static Pad ReadXbox(GamepadReading r)
    {
        var b = r.Buttons; Pad p = Pad.None;
        if (b.HasFlag(GamepadButtons.A)) p |= Pad.A; if (b.HasFlag(GamepadButtons.B)) p |= Pad.B;
        if (b.HasFlag(GamepadButtons.X)) p |= Pad.X; if (b.HasFlag(GamepadButtons.Y)) p |= Pad.Y;
        if (b.HasFlag(GamepadButtons.LeftShoulder)) p |= Pad.L1; if (b.HasFlag(GamepadButtons.RightShoulder)) p |= Pad.R1;
        if (b.HasFlag(GamepadButtons.LeftThumbstick)) p |= Pad.L3; if (b.HasFlag(GamepadButtons.RightThumbstick)) p |= Pad.R3;
        if (b.HasFlag(GamepadButtons.Menu)) p |= Pad.Start; if (b.HasFlag(GamepadButtons.View)) p |= Pad.Select;
        if (b.HasFlag(GamepadButtons.DPadUp) || r.LeftThumbstickY > 0.5) p |= Pad.Up;
        if (b.HasFlag(GamepadButtons.DPadDown) || r.LeftThumbstickY < -0.5) p |= Pad.Down;
        if (b.HasFlag(GamepadButtons.DPadLeft) || r.LeftThumbstickX < -0.5) p |= Pad.Left;
        if (b.HasFlag(GamepadButtons.DPadRight) || r.LeftThumbstickX > 0.5) p |= Pad.Right;
        return p;
    }

    private static Pad ReadRaw(Slot s)
    {
        s.Raw.GetCurrentReading(s.Buttons, s.Switches, s.Axes);
        Pad p = Pad.None;
        foreach (var (index, button) in LayoutFor(s.Raw.HardwareVendorId, s.Raw.HardwareProductId, s.Buttons.Length)) if (index < s.Buttons.Length && s.Buttons[index]) p |= button;
        if (s.Switches.Length > 0)
        {
            var d = s.Switches[0];
            if (d is GameControllerSwitchPosition.Up or GameControllerSwitchPosition.UpLeft or GameControllerSwitchPosition.UpRight) p |= Pad.Up;
            if (d is GameControllerSwitchPosition.Down or GameControllerSwitchPosition.DownLeft or GameControllerSwitchPosition.DownRight) p |= Pad.Down;
            if (d is GameControllerSwitchPosition.Left or GameControllerSwitchPosition.UpLeft or GameControllerSwitchPosition.DownLeft) p |= Pad.Left;
            if (d is GameControllerSwitchPosition.Right or GameControllerSwitchPosition.UpRight or GameControllerSwitchPosition.DownRight) p |= Pad.Right;
        }
        if (s.Axes.Length >= 2)
        {
            double x = s.Axes[0] * 2 - 1, y = s.Axes[1] * 2 - 1; // 0..1 with 0.5 at rest
            if (!s.AxesLive && Math.Abs(x) < 0.3 && Math.Abs(y) < 0.3) s.AxesLive = true;
            if (s.AxesLive)
            {
                if (x < -0.5) p |= Pad.Left; else if (x > 0.5) p |= Pad.Right;
                if (y < -0.5) p |= Pad.Up; else if (y > 0.5) p |= Pad.Down;
            }
        }
        return p;
    }
}
