using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace STREAM;

internal static class MetadataApiKeyStore
{
    // One Windows Credential Manager entry per service: "OMDb" (the default) or "TMDb".
    private static string Target(string service) => "STREAM.IPTV/" + service;
    internal static string Read(string service = "OMDb")
    {
        if (!CredRead(Target(service), 1, 0, out var pointer)) return "";
        try { var credential = Marshal.PtrToStructure<Credential>(pointer); return credential.BlobSize > 0 ? Marshal.PtrToStringUni(credential.Blob, (int)credential.BlobSize/2) ?? "" : ""; }
        finally { CredFree(pointer); }
    }
    internal static void Save(string key, string service = "OMDb")
    {
        key = key.Trim();
        if (key.Length == 0) { if (!CredDelete(Target(service), 1, 0) && Marshal.GetLastWin32Error() != 1168) throw new Win32Exception(); return; }
        byte[] bytes = Encoding.Unicode.GetBytes(key);
        var pointer = Marshal.AllocCoTaskMem(bytes.Length);
        try
        {
            Marshal.Copy(bytes, 0, pointer, bytes.Length);
            var credential = new Credential { Type = 1, TargetName = Target(service), BlobSize = (uint)bytes.Length, Blob = pointer, Persist = 2, UserName = service };
            if (!CredWrite(ref credential, 0)) throw new Win32Exception();
        }
        finally { Marshal.Copy(new byte[bytes.Length], 0, pointer, bytes.Length); Marshal.FreeCoTaskMem(pointer); Array.Clear(bytes); }
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential
    {
        public uint Flags, Type;
        public string TargetName;
        public string? Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint BlobSize;
        public IntPtr Blob;
        public uint Persist, AttributeCount;
        public IntPtr Attributes;
        public string? TargetAlias;
        public string UserName;
    }
    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool CredWrite(ref Credential credential, uint flags);
    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool CredDelete(string target, uint type, uint flags);
    [DllImport("advapi32.dll")] private static extern void CredFree(IntPtr credential);
}
