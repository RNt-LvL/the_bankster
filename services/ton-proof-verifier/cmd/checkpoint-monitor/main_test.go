package main

import "testing"

func TestValidateDatabaseURLRequiresPostgresHostAndExplicitTLS(t *testing.T) {
	valid := []string{
		"postgres://worker:secret@db.example/neondb?sslmode=require",
		"postgresql://worker:secret@db.example/neondb?sslmode=verify-full",
	}
	for _, dsn := range valid {
		if err := validateDatabaseURL(dsn); err != nil {
			t.Errorf("expected valid DSN %q: %v", dsn, err)
		}
	}
}

func TestValidateDatabaseURLRejectsMalformedOrInsecureDSNs(t *testing.T) {
	invalid := []string{
		"",
		"mysql://worker:secret@db.example/neondb?sslmode=require",
		"postgres://worker:secret@/neondb?sslmode=require",
		"postgres://worker:secret@db.example/neondb",
		"postgres://worker:secret@db.example/neondb?sslmode=disable",
		"postgres://worker:secret@db.example/neondb?sslmode=require&sslmode=disable",
		"postgres://worker:secret@db.example/neondb?application_name=sslmode=require",
	}
	for _, dsn := range invalid {
		if err := validateDatabaseURL(dsn); err == nil {
			t.Errorf("expected DSN rejection: %q", dsn)
		}
	}
}
