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

## 5. Notes

Press **Notes** at the top, or press a part and then **Notes**.

1. Choose the project, and a part if you like.
2. Press **Record a note** and speak. Press **Stop and save**.
3. No voice today? Press **Write** or **Add photos**.

The recording is always kept. Without a connection the note waits on your phone and is sent later.

### Make the record button work on your phone

Phones only allow the microphone on a secure address, which starts with `https`. Tailscale makes one for you, and only your own devices can open it.

1. On your server, type:

   ```bash
   sudo workbench secure-address
   ```

2. If it says that secure addresses are not allowed yet, follow the steps it shows. You do that once. The name of your server then appears in a public list of certificates, but nobody outside your Tailscale network can open it.
3. On your phone, switch on Tailscale and open the address the command shows.
4. Sign in, press **Record a note** and allow the microphone.

Without this, use your phone's own recorder and press **Choose a recording**.

### Turn recordings into text

This is off until you turn it on. Press **Settings**, then **Turn on speech to text**. You first see what it costs: a download of 488 MB, 0.7 GB of disk, and about 1 GB of memory while a note is being done.

It makes mistakes with workshop words. Press **Change note** to correct one. If you changed a single word, Workbench offers to get it right from then on.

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

1. Open **Settings**. A dot next to it in the menu means that a new version is ready.
2. Read what is new, then press **Update now**.
3. Wait about a minute. The page comes back by itself.

If the new version does not work, Workbench puts the old version and your projects back by itself, and tells you why.

Two choices are off until you want them: updates by themselves at night, and test versions.

**You have version 0.2.0 or older?** Those do not have the button yet. Type the install command again once. Your projects stay. That also helps if an update ever gets stuck.

## If something is wrong

| What you see | What to do |
| --- | --- |
| The page does not open | Check that you are at home or that Tailscale is on. Then look at Workbench with the command below. |
| You forgot the password | `sudo workbench reset-password` shows a new setup code. Your projects stay. |
| The record button says **Choose a recording** | You are on the address without `https`. See **Make the record button work on your phone**. |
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
