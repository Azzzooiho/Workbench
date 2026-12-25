# Getting started

You need about ten minutes, and a machine with Debian 12 or 13. A virtual machine in Proxmox is fine, and Workbench can share it with other programs. It uses port 7425.

## 1. Open the machine's command line

In Proxmox: click the machine on the left, then **Console**. Sign in.

You can copy the commands below one by one. Press Enter after each.

## 2. Install

Some fresh Debian machines miss two small tools. This adds them. If it says `sudo: command not found`, first type `su -`, give the root password, and leave out the word `sudo` in this guide.

```bash
sudo apt-get install -y curl ca-certificates
```

Then install Workbench:

```bash
curl -fsSL https://raw.githubusercontent.com/azzzooiho/workbench/main/packaging/install.sh | sudo bash
```

It takes about a minute. At the end you see one or two addresses and a **setup code**.

If it stops, it says why, and nothing was changed.

## 3. Open it

1. Open the address in the browser on your phone or computer. It looks like `http://192.168.1.20:7425`.
2. Type the setup code and choose a password.
3. Away from home, switch on Tailscale and use the address that starts with `http://100.`

## 4. Your first project

1. Type a name and press **Create project**.
2. Press **Add 3D files**. Choose files, a ZIP file or a folder.
3. Tick the parts you use, and set how many you need.
4. Press a part, then **Printed**. It turns solid.

Did you download a project file from another Workbench? Press **Open a downloaded project** on the first page instead.

### Parts that do not know their place

STL files often do not say where a part belongs. Those parts stand beside the model.

1. Press the part, then **Put in place**.
2. Tap a yellow dot, which is a screw hole of this part.
3. Tap the blue dot of the hole it belongs on.
4. Press **Flip** or **Turn a little** until it is right, then **Keep it here**.

No holes that fit? Press **By hand**.

### Real print times

Slice the part and export the sliced file from Bambu Studio or OrcaSlicer. In Workbench press the part, **Details**, then **Read from a sliced file**. Without it, Workbench shows a rough estimate and says so.

## Backup

Press **Settings**, then **Download a backup**. Keep the file on another device.

Or make one on the server:

```bash
sudo workbench backup
```

To put a backup back, copy it to the server and use its name:

```bash
sudo workbench restore workbench-backup.zip
```

It first checks the file and asks if you are sure. What was there before is kept in a separate folder, and the command shows where.

## Update

Type the install command again. Your projects stay.

## If something is wrong

| What you see | What to do |
| --- | --- |
| The page does not open | Check that you are at home or that Tailscale is on. Then look at Workbench with the command below. |
| You forgot the password | `sudo workbench reset-password` shows a new setup code. Your projects stay. |
| You lost the setup code | `sudo workbench setup-code` |
| "another program already uses port 7425" | Install with another port: put `-s -- --port 7426` behind `sudo bash` |

```bash
sudo systemctl status workbench
```

## Remove

```bash
sudo apt-get remove workbench
```

Your projects stay in `/var/lib/workbench`, so installing again brings them back.
