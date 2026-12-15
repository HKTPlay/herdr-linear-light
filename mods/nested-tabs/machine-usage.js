// Run the sampler on the machine whose row is being rendered.
export const sampler = `import ctypes, json, platform, re, subprocess, time
from pathlib import Path

if platform.system() == "Darwin":
    lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
    host = lib.mach_host_self()
    def ticks():
        values = (ctypes.c_uint32 * 4)()
        count = ctypes.c_uint32(4)
        if lib.host_statistics(host, 3, values, ctypes.byref(count)) != 0:
            raise OSError("host_statistics")
        return sum(values), values[2]
    vm = subprocess.check_output(["/usr/bin/vm_stat"], text=True)
    page_size = int(re.search(r"page size of (\u005cd+)", vm)[1])
    pages = {k: int(v) for k, v in re.findall(r"^([^:\u005cn]+):\u005cs*(\u005cd+)\u005c.", vm, re.M)}
    capacity = int(subprocess.check_output(["/usr/sbin/sysctl", "-n", "hw.memsize"]))
    used = pages["Anonymous pages"] - pages["Pages purgeable"] + pages["Pages wired down"] + pages["Pages occupied by compressor"]
    memory = 100 * used * page_size / capacity
elif platform.system() == "Linux":
    def ticks():
        with open("/proc/stat") as f:
            values = list(map(int, f.readline().split()[1:9]))
        return sum(values), values[3] + values[4]
    info = {line.split(":")[0]: int(line.split()[1]) for line in Path("/proc/meminfo").read_text().splitlines()}
    memory = 100 * (1 - info["MemAvailable"] / info["MemTotal"])
else:
    raise OSError("unsupported platform")
total, idle = ticks()
time.sleep(0.5)
end, end_idle = ticks()
cpu = 100 * (1 - (end_idle - idle) / (end - total))
print(json.dumps([round(cpu), round(memory)]))`;
