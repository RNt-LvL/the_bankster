package main

import (
	"encoding/json"
	"os"
)

type request struct {
	A int64 `json:"a"`
	B int64 `json:"b"`
}

func main() {
	if len(os.Args) != 2 {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"error": "one JSON argument is required"})
		os.Exit(2)
	}
	var input request
	if err := json.Unmarshal([]byte(os.Args[1]), &input); err != nil {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"error": "invalid JSON"})
		os.Exit(2)
	}
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"sum": input.A + input.B})
}
