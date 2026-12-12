package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestContainer(t *testing.T) {
	for _, name := range []string{"share/test", "../escape", "/absolute"} {
		var data bytes.Buffer
		z := zip.NewWriter(&data)
		f, _ := z.Create(name)
		f.Write([]byte("guest"))
		z.Close()
		digest = fmt.Sprintf("%x", sha256.Sum256(data.Bytes()))
		payloadLength = fmt.Sprint(data.Len())
		d := t.TempDir()
		file := filepath.Join(d, "launcher")
		os.WriteFile(file, append([]byte("stub"), data.Bytes()...), 0600)
		path, err := unpack(file, d)
		if name != "share/test" {
			if err == nil {
				t.Fatal("unsafe path accepted")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if b, _ := os.ReadFile(filepath.Join(path, name)); string(b) != "guest" {
			t.Fatal("payload mismatch")
		}
		if _, err := unpack(file, d); err != nil {
			t.Fatal(err)
		}
		os.WriteFile(file, bytes.Repeat([]byte{1}, data.Len()), 0600)
		if _, err := unpack(file, d); err == nil {
			t.Fatal("corrupt data accepted")
		}
	}
}
func TestRealPayload(t *testing.T) {
	if os.Getenv("CRUX_TEST_FULL") == "" {
		t.Skip()
	}
	d, _ := os.ReadFile("../payload.sha256")
	st, _ := os.Stat("../payload.zip")
	digest = string(d)
	payloadLength = fmt.Sprint(st.Size())
	path, err := unpack("../Try-Crux-Garden.exe", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"Crux.img", "OVMF_VARS.4m.fd", "OVMF_CODE.4m.fd", "qemu-system-x86_64.exe", "share/vgabios-virtio.bin"} {
		if _, err := os.Stat(filepath.Join(path, name)); err != nil {
			t.Fatal(err)
		}
	}
}
