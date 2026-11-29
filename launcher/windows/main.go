package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

//go:embed payload.zip
var payload []byte

var (
	kernel = syscall.NewLazyDLL("kernel32.dll")
	shell  = syscall.NewLazyDLL("shell32.dll")
	user   = syscall.NewLazyDLL("user32.dll")
	client = &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{}}
)

const noWindow = 0x08000000

func wide(s string) *uint16 {
	value, _ := syscall.UTF16PtrFromString(s)
	return value
}

func notify(message string) {
	user.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(wide(message))), uintptr(unsafe.Pointer(wide("Forma"))), 0x40)
}

func openBrowser(url string) error {
	result, _, _ := shell.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(wide("open"))), uintptr(unsafe.Pointer(wide(url))), 0, 0, 1)
	if result <= 32 {
		return fmt.Errorf("浏览器未能自动打开。请访问 %s", url)
	}
	return nil
}

func createOnce(file string, contents []byte) error {
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = f.Write(contents)
	closeErr := f.Close()
	return errors.Join(err, closeErr)
}

func unpack(root string) (string, error) {
	sum := sha256.Sum256(payload)
	installed := filepath.Join(root, fmt.Sprintf("%x", sum[:8]))
	if _, err := os.Stat(filepath.Join(installed, ".complete")); err == nil {
		return installed, nil
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	stage, err := os.MkdirTemp(root, ".install-")
	if err != nil {
		return "", err
	}
	// MkdirTemp created this exact staging directory beneath the app's runtime root.
	defer os.RemoveAll(stage)
	archive, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return "", err
	}
	for _, entry := range archive.File {
		name := filepath.FromSlash(entry.Name)
		if !filepath.IsLocal(name) || !entry.Mode().IsRegular() {
			return "", fmt.Errorf("invalid bundle entry %q", entry.Name)
		}
		if err := extract(entry, filepath.Join(stage, name)); err != nil {
			return "", err
		}
	}
	if err := os.WriteFile(filepath.Join(stage, ".complete"), []byte("ok\n"), 0600); err != nil {
		return "", err
	}
	return installed, os.Rename(stage, installed)
}

func extract(entry *zip.File, file string) error {
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		return err
	}
	r, err := entry.Open()
	if err != nil {
		return err
	}
	defer r.Close()
	w, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	_, err = io.Copy(w, r)
	return errors.Join(err, w.Close())
}

func initialize(bundle, workspace, codexHome string) error {
	for _, dir := range []string{workspace, codexHome, filepath.Join(workspace, "demo"), filepath.Join(codexHome, "skills", "geometry-analysis")} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return err
		}
	}
	for _, pair := range [][2]string{
		{"workspace/AGENTS.md", filepath.Join(workspace, "AGENTS.md")},
		{"demo/box.glb", filepath.Join(workspace, "demo", "box.glb")},
		{"skills/geometry-analysis/SKILL.md", filepath.Join(codexHome, "skills", "geometry-analysis", "SKILL.md")},
	} {
		contents, err := os.ReadFile(filepath.Join(bundle, "app", filepath.FromSlash(pair[0])))
		if err != nil {
			return err
		}
		if err := createOnce(pair[1], contents); err != nil {
			return err
		}
	}
	return createOnce(filepath.Join(codexHome, "config.toml"), []byte("web_search = \"disabled\"\n\n[windows]\nsandbox = \"unelevated\"\n"))
}

func availablePort() (int, error) {
	listener, err := net.Listen("tcp4", "127.0.0.1:10020")
	if err != nil {
		listener, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		return 0, err
	}
	defer listener.Close()
	return listener.Addr().(*net.TCPAddr).Port, nil
}

func isReady(url, workspace string) bool {
	res, err := client.Get(url + "/api/health")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var status struct {
		OK           bool
		ProjectsRoot string
	}
	return res.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&status) == nil && status.OK && strings.EqualFold(filepath.Clean(status.ProjectsRoot), workspace)
}

func localEndpoint(file string) (*url.URL, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	endpoint, err := url.Parse(string(data))
	if err != nil || endpoint.Scheme != "http" || endpoint.Hostname() != "127.0.0.1" || endpoint.Port() == "" || endpoint.User != nil || endpoint.RequestURI() != "/" || endpoint.Fragment != "" {
		return nil, errors.New("Forma 工作台地址无效")
	}
	return endpoint, nil
}

func hasResultsInterface(endpoint string) bool {
	response, err := client.Get(endpoint + "/artifacts.js")
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusOK && strings.Contains(response.Header.Get("Content-Type"), "javascript")
}

// Serve the new UI over a running Forma backend so its tasks and database stay active.
func serveResultsUpdate(root, workspace string, upstream *url.URL, noBrowser bool) error {
	endpointFile := filepath.Join(root, "results-ui.url")
	sum := sha256.Sum256([]byte(strings.ToLower(root)))
	mutex, _, mutexErr := kernel.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(wide(fmt.Sprintf("Local\\FormaResults-%x", sum[:8])))))
	if mutex == 0 {
		return mutexErr
	}
	defer syscall.CloseHandle(syscall.Handle(mutex))
	if mutexErr == syscall.Errno(183) {
		endpoint, err := localEndpoint(endpointFile)
		if err == nil && isReady(endpoint.String(), workspace) {
			if noBrowser {
				return nil
			}
			return openBrowser(endpoint.String())
		}
		return errors.New("成果页面正在加载，请稍后再双击")
	}
	bundle, err := unpack(filepath.Join(root, "versions"))
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	address := listener.Addr().String()
	ui := "http://" + address
	proxy := httputil.NewSingleHostReverseProxy(upstream)
	proxy.FlushInterval = -1
	baseDirector := proxy.Director
	proxy.Director = func(r *http.Request) {
		baseDirector(r)
		r.Host = upstream.Host
		if r.Header.Get("Origin") != "" {
			r.Header.Set("Origin", upstream.String())
		}
	}
	assets := map[string]string{
		"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/style.css": "style.css",
		"/artifacts.js": "artifacts.js", "/geometry-preview.js": "geometry-preview.js", "/model-viewer.min.js": "model-viewer.min.js",
	}
	server := &http.Server{ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if r.Host != address || (origin != "" && origin != ui) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/events" {
			proxy.ServeHTTP(w, r)
			return
		}
		if name, ok := assets[r.URL.Path]; ok {
			w.Header().Set("Cache-Control", "no-store")
			http.ServeFile(w, r, filepath.Join(bundle, "app", "public", name))
			return
		}
		http.NotFound(w, r)
	})}
	if err := os.WriteFile(endpointFile, []byte(ui), 0600); err != nil {
		return err
	}
	defer os.Remove(endpointFile)
	if !noBrowser {
		go func() {
			if err := openBrowser(ui); err != nil {
				notify(err.Error())
			}
		}()
	}
	go func() {
		failures := 0
		for range time.Tick(4 * time.Second) {
			if isReady(upstream.String(), workspace) {
				failures = 0
			} else if failures++; failures >= 10 {
				server.Close()
				return
			}
		}
	}()
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func selfTest(bundle string, log *os.File) error {
	cmd := exec.Command(filepath.Join(bundle, "runtime", "python", "python.exe"), filepath.Join(bundle, "app", "runtime", "geometry.py"), "features", filepath.Join(bundle, "app", "demo", "box.glb"))
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow}
	cmd.Stderr = log
	output, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("内置 Python 几何自检: %w", err)
	}
	var result struct {
		Objects []struct{ Volume float64 }
	}
	if err := json.Unmarshal(output, &result); err != nil || len(result.Objects) != 1 || result.Objects[0].Volume != 24 {
		return errors.New("内置几何测试的体积结果错误")
	}
	fmt.Fprintln(log, "SELF-TEST PASSED: bundled Codex App Server ready; bundled Python mesh volume=24")
	return nil
}

func run(root string, check, noBrowser bool) error {
	root, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	workspace := filepath.Join(root, "workspace")
	endpoint := filepath.Join(root, "workbench.url")
	sum := sha256.Sum256([]byte(strings.ToLower(root)))
	mutex, _, mutexErr := kernel.NewProc("CreateMutexW").Call(0, 1, uintptr(unsafe.Pointer(wide(fmt.Sprintf("Local\\FormaAgent-%x", sum[:8])))))
	if mutex == 0 {
		return mutexErr
	}
	defer syscall.CloseHandle(syscall.Handle(mutex))
	if mutexErr == syscall.Errno(183) {
		if check {
			return errors.New("自检需要独立的数据目录")
		}
		current, err := localEndpoint(endpoint)
		if err == nil && isReady(current.String(), workspace) {
			if hasResultsInterface(current.String()) {
				if noBrowser {
					return nil
				}
				return openBrowser(current.String())
			}
			return serveResultsUpdate(root, workspace, current, noBrowser)
		}
		return errors.New("Forma 正在启动，请稍后再双击")
	}
	defer kernel.NewProc("ReleaseMutex").Call(mutex)

	bundle, err := unpack(filepath.Join(root, "versions"))
	if err != nil {
		return fmt.Errorf("展开 Forma 运行时: %w", err)
	}
	codexHome := filepath.Join(root, "codex-home")
	if err := initialize(bundle, workspace, codexHome); err != nil {
		return err
	}
	port, err := availablePort()
	if err != nil {
		return err
	}
	url := fmt.Sprintf("http://127.0.0.1:%d", port)
	log, err := os.Create(filepath.Join(root, "startup.log"))
	if err != nil {
		return err
	}
	defer log.Close()
	python := filepath.Join(bundle, "runtime", "python", "python.exe")
	node := filepath.Join(bundle, "runtime", "node", "node.exe")
	codex := filepath.Join(bundle, "runtime", "codex", "bin", "codex.exe")
	cmd := exec.Command(node, "server.js")
	cmd.Dir = filepath.Join(bundle, "app")
	cmd.Stdout, cmd.Stderr = log, log
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow}
	cmd.Env = append(os.Environ(),
		"PATH="+strings.Join([]string{filepath.Dir(python), filepath.Dir(node), filepath.Join(bundle, "runtime", "codex", "codex-path"), os.Getenv("PATH")}, ";"),
		"NODE_OPTIONS=", "PYTHONPATH=", "PYTHONHOME=", "PYTHONIOENCODING=utf-8", "MPLBACKEND=Agg",
		"CODEX_BIN="+codex, "CODEX_EXTRA_ARGS=", "CODEX_HOME="+codexHome, "CODEX_MODELS_JSON="+filepath.Join(codexHome, "models.json"), "CODEX_PROVIDER_STATE="+filepath.Join(codexHome, "provider.json"),
		"CODEX_API_KEY=", "CODEX_BASE_URL=", "CODEX_MODEL=", "CODEX_PROVIDER=",
		"CODEX_WEB_HOST=127.0.0.1", fmt.Sprintf("CODEX_WEB_PORT=%d", port), "CODEX_PROJECTS_ROOT="+workspace, "CODEX_DEFAULT_CWD="+workspace,
		"CODEX_APPROVAL_POLICY=on-request", "CODEX_SANDBOX=workspace-write", "AGENT_ALLOW_RAW_SHELL=0", "FORMA_PYTHON_BIN="+python,
	)
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	defer cmd.Process.Kill()
	deadline := time.Now().Add(65 * time.Second)
	for !isReady(url, workspace) {
		if time.Now().After(deadline) {
			return errors.New("Forma 后端未在 65 秒内就绪")
		}
		select {
		case err := <-done:
			return fmt.Errorf("Forma 后端提前退出: %v", err)
		case <-time.After(250 * time.Millisecond):
		}
	}
	if check {
		return selfTest(bundle, log)
	}
	if err := os.WriteFile(endpoint, []byte(url), 0600); err != nil {
		return err
	}
	defer os.Remove(endpoint)
	if !noBrowser {
		if err := openBrowser(url); err != nil {
			notify(err.Error())
		}
	}
	return <-done
}

func main() {
	defaultRoot := filepath.Join(os.Getenv("LOCALAPPDATA"), "FormaAgent")
	root := flag.String("data-dir", defaultRoot, "Forma data directory")
	check := flag.Bool("self-test", false, "verify backend and bundled geometry runtime, then exit")
	noBrowser := flag.Bool("no-browser", false, "start the workbench without opening a browser")
	flag.Parse()
	if err := run(*root, *check, *noBrowser); err != nil {
		message := fmt.Sprintf("Forma 启动失败\n%s\n\n启动日志\n%s", err, filepath.Join(*root, "startup.log"))
		fmt.Fprintln(os.Stderr, message)
		if !*check && !*noBrowser {
			notify(message)
		}
		os.Exit(1)
	}
}
