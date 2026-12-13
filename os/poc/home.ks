# Interactive only. Leave all storage selection and partitioning to the owner.
text
lang en_US.UTF-8
keyboard us
timezone Etc/UTC --utc
rootpw --lock
ostreecontainer --transport=oci --url=/run/install/repo/crux.oci --no-signature-verification
%post --erroronfail
systemctl enable greetd.service
systemctl set-default graphical.target
%end
