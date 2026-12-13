package main

import (
	"archive/zip"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
)

var digest, payloadLength string

func unpack(file, base string) (string, error) {
	size, err := strconv.ParseInt(payloadLength, 10, 64)
	if err != nil || size <= 0 || len(digest) != 64 {
		return "", fmt.Errorf("invalid build manifest")
	}
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	if size > info.Size() {
		return "", fmt.Errorf("incomplete download")
	}
	payload := io.NewSectionReader(f, info.Size()-size, size)
	hash := sha256.New()
	if _, err = io.Copy(hash, payload); err != nil {
		return "", err
	}
	if fmt.Sprintf("%x", hash.Sum(nil)) != digest {
		return "", fmt.Errorf("download checksum failed")
	}
	z, err := zip.NewReader(payload, size)
	if err != nil {
		return "", err
	}
	if err = os.MkdirAll(base, 0700); err != nil {
		return "", err
	}
	dest := filepath.Join(base, digest[:20])
	if _, err = os.Stat(filepath.Join(dest, "ready")); err == nil {
		return dest, nil
	}
	stage, err := os.MkdirTemp(base, "extract-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(stage)
	for _, item := range z.File {
		if err = extract(stage, item); err != nil {
			return "", err
		}
	}
	if err = os.WriteFile(filepath.Join(stage, "ready"), []byte(digest), 0600); err != nil {
		return "", err
	}
	if err = os.Rename(stage, dest); err != nil {
		return "", err
	}
	return dest, nil
}

func extract(dir string, item *zip.File) error {
	path, err := filepath.Localize(item.Name)
	if err != nil || !filepath.IsLocal(path) || !item.Mode().IsRegular() {
		return fmt.Errorf("invalid package entry %q", item.Name)
	}
	path = filepath.Join(dir, path)
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	in, err := item.Open()
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	return err
}
