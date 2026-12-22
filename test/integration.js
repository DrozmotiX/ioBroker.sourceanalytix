const path = require("path");
const { tests } = require("@iobroker/testing");

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
// Test against the released JS-Controller (npm "latest") instead of the nightly "dev" build,
// which is republished several times a day and made "setup first" fail at random.
tests.integration(path.join(__dirname, ".."), {
	controllerVersion: "latest",
});
